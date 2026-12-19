use crate::compiler::Config;
use grass_compiler::sass_value::QuoteKind;
use grass_compiler::{
    Builtin, Options, OutputStyle, Result as SassResult, Visitor,
    sass_value::{ArgumentResult, Value},
};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::ffi::OsStr;
use std::path::Path;

#[derive(Clone)]
struct SassCompileContext {
    theme_name: String,
    assets: HashSet<String>,
}

thread_local! {
    static SASS_COMPILE_CONTEXT: RefCell<Option<SassCompileContext>> = const { RefCell::new(None) };
}

fn jinya_asset(mut args: ArgumentResult, _: &mut Visitor) -> SassResult<Value> {
    args.max_args(1)?;

    let context = SASS_COMPILE_CONTEXT
        .with(|context| context.borrow().clone())
        .ok_or_else(|| ("Sass compile context not set", args.span()))?;

    if let Value::String(asset_name, _) = args.get_err(0, "asset")? {
        if !context.assets.contains(&asset_name) {
            return Err((format!("Asset {asset_name} does not exist"), args.span()).into());
        }

        Ok(Value::String(
            format!(
                "url('/jinya-content/themes/{}/asset/{asset_name}')",
                context.theme_name
            ),
            QuoteKind::Quoted,
        )
        .unquote())
    } else {
        Err(("Asset name not given", args.span()).into())
    }
}

async fn compile_file(
    theme_name: &str,
    theme_path: &Path,
    config: &Config,
    file: &str,
    variables: &HashMap<String, String>,
) -> anyhow::Result<(String, String)> {
    let stylesheet_path = theme_path.join(file);
    let stylesheet = tokio::fs::read_to_string(&stylesheet_path).await?;
    let variables_style = variables
        .iter()
        .map(|(key, value)| format!("{key}: {value};"))
        .collect::<Vec<_>>()
        .join("\n");

    let styles_directory = stylesheet_path.parent().unwrap_or(theme_path);

    let options = Options::default()
        .add_custom_fn("jinya-asset", Builtin::new(jinya_asset))
        .load_path(styles_directory)
        .style(OutputStyle::Compressed);

    let context = SassCompileContext {
        theme_name: theme_name.to_owned(),
        assets: config.assets.keys().cloned().collect(),
    };

    SASS_COMPILE_CONTEXT.with(|compile_context| {
        *compile_context.borrow_mut() = Some(context);
    });

    let stylesheet = format!("{variables_style}\n\n{stylesheet}");
    let compiled = grass::from_string(&stylesheet, &options);
    SASS_COMPILE_CONTEXT.with(|compile_context| {
        *compile_context.borrow_mut() = None;
    });

    if let Err(err) = &compiled {
        log::error!("Failed to compile {file}: {err}");
    }
    let compiled = compiled?;

    let filename = stylesheet_path.file_stem().unwrap_or(OsStr::new(file));
    let hash = md5::compute(&compiled);

    let cached_name = format!("{}.{hash:x}.css", filename.to_string_lossy(),);

    Ok((cached_name, compiled))
}

pub async fn compile_scss(
    theme_name: &str,
    config: &Config,
    variables: HashMap<String, String>,
) -> anyhow::Result<HashMap<String, String>> {
    let base_path = std::env::var("THEME_PATH")?;
    let theme_path = Path::new(&base_path).join(theme_name);

    let mut result = HashMap::new();

    for file in &config.styles.files {
        let (name, compiled) =
            compile_file(theme_name, &theme_path, config, file, &variables).await?;
        result.insert(name, compiled);
    }

    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::compile_file;
    use crate::compiler::{Config, Styles};
    use std::collections::HashMap;

    fn config(assets: &[&str]) -> Config {
        Config {
            styles: Styles { files: Vec::new() },
            assets: assets
                .iter()
                .map(|asset| ((*asset).to_owned(), String::new()))
                .collect(),
            scripts: Vec::new(),
        }
    }

    #[tokio::test]
    async fn compiles_stylesheet_with_theme_asset_url_and_variables() {
        let theme_directory = tempfile::tempdir().unwrap();
        tokio::fs::write(
            theme_directory.path().join("style.scss"),
            ".logo { background-image: jinya-asset(\"logo.svg\"); color: $brand; }",
        )
        .await
        .unwrap();
        let variables = HashMap::from([(String::from("$brand"), String::from("#123456"))]);

        let (filename, css) = compile_file(
            "sample-theme",
            theme_directory.path(),
            &config(&["logo.svg"]),
            "style.scss",
            &variables,
        )
        .await
        .unwrap();

        assert!(filename.starts_with("style."));
        assert!(filename.ends_with(".css"));
        assert!(css.contains("/jinya-content/themes/sample-theme/asset/logo.svg"));
        assert!(css.contains("#123456"));
    }

    #[tokio::test]
    async fn rejects_references_to_missing_assets() {
        let theme_directory = tempfile::tempdir().unwrap();
        tokio::fs::write(
            theme_directory.path().join("style.scss"),
            ".logo { background-image: jinya-asset(\"missing.svg\"); }",
        )
        .await
        .unwrap();

        let result = compile_file(
            "sample-theme",
            theme_directory.path(),
            &config(&[]),
            "style.scss",
            &HashMap::new(),
        )
        .await;

        assert!(
            result
                .unwrap_err()
                .to_string()
                .contains("Asset missing.svg does not exist")
        );
    }

    #[tokio::test]
    async fn rejects_non_string_asset_names() {
        let theme_directory = tempfile::tempdir().unwrap();
        tokio::fs::write(
            theme_directory.path().join("style.scss"),
            ".logo { background-image: jinya-asset(123); }",
        )
        .await
        .unwrap();

        let result = compile_file(
            "sample-theme",
            theme_directory.path(),
            &config(&[]),
            "style.scss",
            &HashMap::new(),
        )
        .await;

        assert!(
            result
                .unwrap_err()
                .to_string()
                .contains("Asset name not given")
        );
    }

    #[tokio::test]
    async fn reports_invalid_scss() {
        let theme_directory = tempfile::tempdir().unwrap();
        tokio::fs::write(
            theme_directory.path().join("style.scss"),
            ".logo { color: }",
        )
        .await
        .unwrap();

        let result = compile_file(
            "sample-theme",
            theme_directory.path(),
            &config(&[]),
            "style.scss",
            &HashMap::new(),
        )
        .await;

        assert!(result.is_err());
    }
}
