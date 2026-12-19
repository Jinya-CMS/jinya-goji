use crate::compiler::Config;
use std::collections::HashMap;
use std::ffi::OsStr;
use std::path::Path;
use swc_next_allocator::Allocator;
use swc_next_ecma_ast::{Diagnostic, Lang, Severity, SourceType};
use swc_next_ecma_codegen::{Options as GeneratorOptions, generate};
use swc_next_ecma_minifier::{CompressOptions, MangleOptions, Minifier, MinifierOptions};
use swc_next_ecma_parser::{CommentMode, NoTokenParserConfig, Options as ParseOptions, Parser};

fn minify_script(source: &str) -> anyhow::Result<String> {
    let allocator = Allocator::new();
    let parse_options = ParseOptions {
        source_type: SourceType::Unambiguous,
        lang: Lang::Js,
        preserve_parens: false,
        comments: CommentMode::Annotations,
        ..ParseOptions::default()
    };
    let parsed = Parser::init(&allocator, source, parse_options, NoTokenParserConfig).parse();
    check_diagnostics(&parsed.diagnostics)?;

    let mut ast = parsed.ast;
    Minifier::minify(
        &mut ast,
        MinifierOptions {
            compress: Some(CompressOptions::default()),
            mangle: Some(MangleOptions::default()),
        },
    );

    Ok(generate(
        &ast,
        GeneratorOptions {
            minify: true,
            comments: false,
            ..GeneratorOptions::default()
        },
    )
    .code)
}

fn check_diagnostics(diagnostics: &[Diagnostic]) -> anyhow::Result<()> {
    if let Some(error) = diagnostics
        .iter()
        .find(|diagnostic| diagnostic.severity == Severity::Error)
    {
        anyhow::bail!(
            "{} at {}..{}",
            error.message,
            error.span.start,
            error.span.end
        );
    }

    Ok(())
}

pub async fn minify_js(
    theme_name: &str,
    config: &Config,
) -> anyhow::Result<HashMap<String, String>> {
    let mut result = HashMap::new();
    for file in &config.scripts {
        let full_path = Path::new(&std::env::var("THEME_PATH")?)
            .join(theme_name)
            .join(file);
        let script = tokio::fs::read_to_string(&full_path).await?;

        let extension = full_path.extension().unwrap_or(OsStr::new("js"));
        let filename = full_path.file_stem().unwrap_or(OsStr::new(file));
        let hash = md5::compute(&script);

        let cached_name = format!(
            "{}.{hash:x}.{}",
            filename.to_string_lossy(),
            extension.to_string_lossy()
        );
        let minified = minify_script(&script);
        if let Err(err) = &minified {
            log::error!("Failed to minify {file}: {err}");
        }
        result.insert(cached_name, minified?);
    }

    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::minify_script;

    #[test]
    fn compresses_and_mangles_javascript() {
        let source = "function calculate(longParameterName) { const intermediate = longParameterName + 1; return intermediate; } console.log(calculate(1));";
        let minified = minify_script(source).unwrap();

        assert!(minified.len() < source.len());
        assert!(!minified.contains("longParameterName"));
        assert!(!minified.contains("intermediate"));
    }

    #[test]
    fn parses_and_minifies_module_syntax() {
        let minified = minify_script("export const answer = 40 + 2;").unwrap();

        assert!(minified.starts_with("export"));
        assert!(minified.contains("answer"));
        assert!(minified.contains("42"));
    }

    #[test]
    fn rejects_invalid_javascript() {
        assert!(minify_script("function {").is_err());
    }
}
