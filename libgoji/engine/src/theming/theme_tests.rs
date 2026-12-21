use super::Theme;
use dbal::models::theme::{BoolOrString, Theme as DbTheme};
use std::collections::HashMap;

fn db_theme(path: &std::path::Path) -> DbTheme {
    DbTheme {
        id: 42,
        name: String::from("example"),
        path: path.to_string_lossy().into_owned(),
        ..Default::default()
    }
}

#[tokio::test]
async fn loads_theme_yaml_and_defaults_api_flag() {
    let dir = tempfile::tempdir().unwrap();
    tokio::fs::write(
        dir.path().join("theme.yaml"),
        "configuration:\n  display:\n    enabled: true\n    label: Default\nassets:\n  logo: logo.svg\n",
    )
    .await
    .unwrap();

    let theme = Theme::new(db_theme(dir.path())).await.unwrap();

    assert_eq!(theme.db_theme.id, 42);
    assert_eq!(theme.db_theme.name, "example");
    assert_eq!(theme.db_theme.path, dir.path().to_str().unwrap());
    assert!(!theme.has_api);
    assert_eq!(theme.assets["logo"], "logo.svg");
    assert!(matches!(
        theme.get_config("display".into(), "enabled".into()),
        Some(BoolOrString::Bool(true))
    ));
    assert!(
        matches!(theme.get_config("display".into(), "label".into()), Some(BoolOrString::String(value)) if value == "Default")
    );
}

#[tokio::test]
async fn configuration_overrides_and_falls_back_per_key() {
    let dir = tempfile::tempdir().unwrap();
    tokio::fs::write(
        dir.path().join("theme.yaml"),
        "hasApi: true\nconfiguration:\n  display:\n    enabled: true\n    label: Default\n    fallback: From defaults\n  other:\n    enabled: false\nassets: {}\n",
    )
    .await
    .unwrap();
    let mut db = db_theme(dir.path());
    db.configuration.insert(
        "display".into(),
        HashMap::from([
            ("enabled".into(), BoolOrString::Bool(false)),
            ("label".into(), BoolOrString::String("Override".into())),
            ("extra".into(), BoolOrString::String("Extra".into())),
        ]),
    );

    let theme = Theme::new(db).await.unwrap();

    assert!(theme.has_api);
    assert!(matches!(
        theme.get_config("display".into(), "enabled".into()),
        Some(BoolOrString::Bool(false))
    ));
    assert!(
        matches!(theme.get_config("display".into(), "label".into()), Some(BoolOrString::String(value)) if value == "Override")
    );
    assert!(
        matches!(theme.get_config("display".into(), "extra".into()), Some(BoolOrString::String(value)) if value == "Extra")
    );
    assert!(
        matches!(theme.get_config("display".into(), "fallback".into()), Some(BoolOrString::String(value)) if value == "From defaults")
    );
    assert!(matches!(
        theme.get_config("other".into(), "enabled".into()),
        Some(BoolOrString::Bool(false))
    ));
    assert!(
        theme
            .get_config("display".into(), "missing".into())
            .is_none()
    );
    assert!(
        theme
            .get_config("missing".into(), "enabled".into())
            .is_none()
    );
}

#[tokio::test]
async fn reports_missing_and_invalid_theme_yaml() {
    let dir = tempfile::tempdir().unwrap();
    let error = Theme::new(db_theme(dir.path())).await.unwrap_err();
    assert!(
        error
            .to_string()
            .contains(&dir.path().join("theme.yaml").display().to_string())
    );

    for yaml in [
        "configuration: [",
        "configuration: {}\nassets: []\n",
        "configuration:\n  display:\n    enabled: 42\nassets: {}\n",
    ] {
        tokio::fs::write(dir.path().join("theme.yaml"), yaml)
            .await
            .unwrap();
        assert!(
            Theme::new(db_theme(dir.path())).await.is_err(),
            "accepted invalid YAML: {yaml}"
        );
    }
}
