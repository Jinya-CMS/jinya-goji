use maud::{DOCTYPE, Html, html};
use serde_json::{Value, json};

wit_bindgen::generate!({
    path: "../../theming/wit",
    world: "goji-theme",
    additional_derives: [serde::Serialize],
});

use jinya::goji::{db, request, theme};

struct DummyTheme;

fn linked_data() -> Value {
    let menu = theme::find_menu_by_theme("sample");
    let items = menu
        .as_ref()
        .map(|menu| menu_tree(db::find_menu_items_by_menu(menu.id), 0));
    let gallery = theme::find_gallery_by_theme("sample");
    let gallery_files = gallery
        .as_ref()
        .map(|gallery| db::find_gallery_files(gallery.id));
    let modern_page = theme::find_modern_page_by_theme("sample");
    let modern_sections = modern_page
        .as_ref()
        .map(|page| db::find_modern_page_sections(page.id));
    let category = theme::find_blog_category_by_theme("sample");
    let posts = category
        .as_ref()
        .map(|category| db::find_blog_posts_by_category(category.id, true));
    json!({
        "type": "theme-links",
        "file": theme::find_file_by_theme("sample"),
        "gallery": gallery,
        "gallery_files": gallery_files,
        "menu": menu,
        "menu_items": items,
        "classic_page": theme::find_classic_page_by_theme("sample"),
        "modern_page": modern_page,
        "modern_page_sections": modern_sections,
        "blog_category": category,
        "blog_posts": posts,
        "configuration": {
            "label": config_value(theme::get_theme_config_value("display", "label")),
            "enabled": config_value(theme::get_theme_config_value("display", "enabled")),
        },
    })
}

fn config_value(value: Option<theme::BoolOrString>) -> Value {
    match value {
        Some(theme::BoolOrString::BoolValue(value)) => json!(value),
        Some(theme::BoolOrString::StringValue(value)) => json!(value),
        None => Value::Null,
    }
}

fn menu_tree(items: Vec<MenuItem>, depth: usize) -> Vec<Value> {
    items
        .into_iter()
        .map(|item| {
            let children = if depth < 32 {
                menu_tree(db::find_menu_items_by_menu_item(item.id), depth + 1)
            } else {
                Vec::new()
            };
            json!({"item": item, "children": children})
        })
        .collect()
}

fn navigation_route(route: &str) -> Option<String> {
    let route = route.trim();
    if route.is_empty() {
        None
    } else if route.starts_with("https://") || route.starts_with("http://") {
        Some(route.to_owned())
    } else if route.contains(':') || route.starts_with("//") {
        None
    } else {
        Some(format!("/{}", route.trim_start_matches('/')))
    }
}

fn navigation(items: &[Value]) -> Html {
    html! {
        @if !items.is_empty() {
            ul {
                @for entry in items {
                    @let item = &entry["item"];
                    @let title = item["title"].as_str().unwrap_or("");
                    @let route = item["route"].as_str().and_then(navigation_route);
                    li {
                        @if let Some(route) = route {
                            a href=(route) { (title) }
                        } @else {
                            (title)
                        }
                        (navigation(entry["children"].as_array().map(Vec::as_slice).unwrap_or(&[])))
                    }
                }
            }
        }
    }
}

fn render(data: Vec<Value>, styles: &str, scripts: &str) -> String {
    let items = data.last().and_then(|links| links["menu_items"].as_array());
    let output = serde_json::to_string_pretty(&data).expect("theme data is JSON serializable");
    html! {
        (DOCTYPE)
        html lang="en" {
            head {
                meta charset="utf-8";
                meta name="viewport" content="width=device-width, initial-scale=1";
                title { "Dummy test theme" }
                (Html::from_already_escaped(styles.to_owned()))
            }
            body {
                header {
                    h1 { "Dummy test theme" }
                    nav aria-label="Theme menu" {
                        a href="/" { "Home" }
                        @if let Some(items) = items { (navigation(items)) }
                    }
                }
                main {
                    button type="button" data-copy-json { "Copy JSON" }
                    pre data-json { (output) }
                }
                (Html::from_already_escaped(scripts.to_owned()))
            }
        }
    }
    .into_string()
}

fn response(object: Value, status_code: u16) -> ThemeResponse {
    let data = vec![object, linked_data()];
    ThemeResponse {
        content: if request::is_api_request() {
            serde_json::to_string_pretty(&data).expect("theme data is JSON serializable")
        } else {
            render(data, &theme::styles(), &theme::scripts())
        },
        status_code,
    }
}

impl Guest for DummyTheme {
    async fn handle_blog_category(entity: BlogCategory) -> ThemeResponse {
        let posts = db::find_blog_posts_by_category(entity.id, true);
        response(
            json!({"type": "blog-category", "object": entity, "posts": posts}),
            200,
        )
    }

    async fn handle_blog_post(entity: BlogPost) -> ThemeResponse {
        let sections = db::find_blog_post_sections(entity.id);
        response(
            json!({"type": "blog-post", "object": entity, "sections": sections}),
            200,
        )
    }

    async fn handle_blog_homepage() -> ThemeResponse {
        response(
            json!({"type": "blog-homepage", "posts": db::find_all_blog_posts(), "categories": db::find_all_blog_categories()}),
            200,
        )
    }

    async fn handle_homepage() -> ThemeResponse {
        response(json!({"type": "homepage"}), 200)
    }

    async fn handle_gallery(entity: Gallery) -> ThemeResponse {
        let files = db::find_gallery_files(entity.id);
        response(
            json!({"type": "gallery", "object": entity, "files": files}),
            200,
        )
    }

    async fn handle_modern_page(entity: ModernPage) -> ThemeResponse {
        let sections = db::find_modern_page_sections(entity.id);
        response(
            json!({"type": "modern-page", "object": entity, "sections": sections}),
            200,
        )
    }

    async fn handle_classic_page(entity: ClassicPage) -> ThemeResponse {
        response(json!({"type": "classic-page", "object": entity}), 200)
    }

    async fn handle_profile(entity: User) -> ThemeResponse {
        response(json!({"type": "profile", "object": entity}), 200)
    }

    async fn handle_error(status_code: u16) -> ThemeResponse {
        response(
            json!({"type": "error", "status_code": status_code}),
            status_code,
        )
    }
}

export!(DummyTheme);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_json_safely_and_preserves_menu_routes_and_nested_items() {
        let data = vec![
            json!({"type": "classic-page", "object": {"content": "</pre><script>alert(1)</script>&\""}}),
            json!({"type": "theme-links", "menu_items": [
                {"item": {"title": "Parent & child", "route": null}, "children": [
                    {"item": {"title": "Page", "route": "/page"}, "children": []}
                ]}
            ]}),
        ];
        let output = render(
            data,
            "<link rel=\"stylesheet\">",
            "<script src=\"helper.js\"></script>",
        );
        assert!(output.contains("&lt;/pre&gt;&lt;script&gt;"));
        assert!(!output.contains("</pre><script>alert(1)</script>"));
        assert!(output.contains("Parent &amp; child"));
        assert!(output.contains("href=\"/page\""));
        assert!(output.contains("<link rel=\"stylesheet\">"));
        assert!(output.contains("<script src=\"helper.js\"></script>"));
    }

    #[test]
    fn renders_empty_menu_and_json_array() {
        let output = render(
            vec![json!({"type": "homepage"}), json!({"menu_items": null})],
            "",
            "",
        );
        assert!(output.contains("[\n"));
        assert!(output.contains("&quot;homepage&quot;"));
        assert!(!output.contains("<ul>"));
    }

    #[test]
    fn handles_internal_external_and_unsafe_menu_routes() {
        assert_eq!(navigation_route("/page"), Some("/page".into()));
        assert_eq!(navigation_route("page"), Some("/page".into()));
        assert_eq!(
            navigation_route("https://example.test/a"),
            Some("https://example.test/a".into())
        );
        assert_eq!(
            navigation_route("http://example.test/"),
            Some("http://example.test/".into())
        );
        assert_eq!(navigation_route("javascript:alert(1)"), None);
        assert_eq!(navigation_route("//example.test/"), None);
        assert_eq!(navigation_route(""), None);
    }
}
