use anyhow::anyhow;
use sea_orm::entity::prelude::*;
use sea_orm::entity::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use wasi_bridge;

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, Eq, Serialize, Deserialize)]
#[sea_orm(table_name = "theme")]
#[serde(rename_all = "camelCase")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i32,
    pub name: String,
    pub path: String,
    pub scss_variables: String,
    pub configuration: String,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {
    #[sea_orm(
        belongs_to = "crate::models::configuration::Entity",
        from = "crate::models::theme::Column::Id",
        to = "crate::models::configuration::Column::CurrentFrontendThemeId"
    )]
    Configuration,
}

impl ActiveModelBehavior for ActiveModel {}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum BoolOrString {
    Bool(bool),
    String(String),
}

impl From<BoolOrString> for wasi_bridge::jinya::goji::theme::BoolOrString {
    fn from(value: BoolOrString) -> Self {
        match value {
            BoolOrString::Bool(val) => {
                wasi_bridge::jinya::goji::theme::BoolOrString::BoolValue(val)
            }
            BoolOrString::String(val) => {
                wasi_bridge::jinya::goji::theme::BoolOrString::StringValue(val)
            }
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct Theme {
    pub id: i32,
    pub name: String,
    pub path: String,
    pub scss_variables: HashMap<String, String>,
    pub configuration: HashMap<String, HashMap<String, BoolOrString>>,
}

impl TryInto<Theme> for Model {
    type Error = anyhow::Error;

    fn try_into(self) -> Result<Theme, Self::Error> {
        let variables = serde_json::from_str(&self.scss_variables).map_err(|err| anyhow!(err))?;
        let configuration =
            serde_json::from_str(&self.configuration).map_err(|err| anyhow!(err))?;

        Ok(Theme {
            id: self.id,
            name: self.name,
            path: self.path,
            scss_variables: variables,
            configuration,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::{BoolOrString, Model, Theme};

    #[test]
    fn converts_json_model_fields_into_theme_configuration() {
        let model = Model {
            id: 7,
            name: String::from("sample"),
            path: String::from("/themes/sample"),
            scss_variables: String::from(r##"{"brand":"#123456"}"##),
            configuration: String::from(r#"{"display":{"enabled":true,"label":"Sample"}}"#),
        };

        let theme: Theme = model.try_into().unwrap();

        assert_eq!(theme.id, 7);
        assert_eq!(theme.scss_variables.get("brand").unwrap(), "#123456");
        assert!(matches!(
            theme.configuration["display"]["enabled"],
            BoolOrString::Bool(true)
        ));
        assert!(matches!(
            &theme.configuration["display"]["label"],
            BoolOrString::String(label) if label == "Sample"
        ));
    }

    #[test]
    fn rejects_invalid_json_model_fields() {
        for (scss_variables, configuration) in [("not-json", "{}"), ("{}", "not-json")] {
            let model = Model {
                id: 7,
                name: String::from("sample"),
                path: String::from("/themes/sample"),
                scss_variables: String::from(scss_variables),
                configuration: String::from(configuration),
            };

            let theme: Result<Theme, _> = model.try_into();
            assert!(theme.is_err());
        }
    }

    #[test]
    fn converts_boolean_and_string_settings_to_wasi_values() {
        let bool_value: wasi_bridge::jinya::goji::theme::BoolOrString =
            BoolOrString::Bool(true).into();
        let string_value: wasi_bridge::jinya::goji::theme::BoolOrString =
            BoolOrString::String(String::from("enabled")).into();

        assert!(matches!(
            bool_value,
            wasi_bridge::jinya::goji::theme::BoolOrString::BoolValue(true)
        ));
        assert!(matches!(
            string_value,
            wasi_bridge::jinya::goji::theme::BoolOrString::StringValue(value)
                if value == "enabled"
        ));
    }
}
