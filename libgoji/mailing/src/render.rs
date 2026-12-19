use mrml::prelude::render::RenderOptions;

pub enum MrmlError {
    ParseError,
    RenderError,
}

pub fn render_template(tmpl: &str) -> Result<String, MrmlError> {
    mrml::parse(tmpl)
        .map_err(|err| {
            log::error!("Failed to parse template {err}");
            MrmlError::ParseError
        })?
        .element
        .render(&RenderOptions::default())
        .map_err(|err| {
            log::error!("Failed to render template {err}");
            MrmlError::RenderError
        })
}

#[cfg(test)]
mod tests {
    use super::{MrmlError, render_template};

    #[test]
    fn renders_a_valid_mjml_template_to_html() {
        let rendered = match render_template(
            "<mjml><mj-body><mj-section><mj-column><mj-text>Hello, Goji!</mj-text></mj-column></mj-section></mj-body></mjml>",
        ) {
            Ok(rendered) => rendered,
            Err(_) => panic!("valid MJML should render successfully"),
        };

        assert!(rendered.contains("Hello, Goji!"));
        assert!(rendered.contains("<html"));
    }

    #[test]
    fn returns_parse_error_for_invalid_mjml() {
        assert!(matches!(
            render_template("<mjml>"),
            Err(MrmlError::ParseError)
        ));
    }
}
