import de from '../../../lang/de.json' with { type: 'json' };
import en from '../../../lang/en.json' with { type: 'json' };

/**
 * Gets the value by the given path
 *
 * @param obj {Object}
 * @param path {string}
 * @param def {string}
 * @return {string}
 */
function getByPath({ obj, path = '', def = '' }) {
  const key = path.includes('.') ? path : path.replaceAll('-', '.');
  return obj[key] || def;
}

export function getLanguage() {
  if (navigator.language.toLowerCase().startsWith('de')) {
    return 'de';
  }

  return 'en';
}

/**
 * Localizes the given key and returns the matching string
 * @param key {string}
 * @param values {Object}
 * @return string
 */
export default function localize({ key, values = {} }) {
  let localized = key;
  if (getLanguage() === 'de') {
    localized = getByPath({
      obj: de,
      path: key.toLowerCase(),
      def: key.toLowerCase(),
    });
  } else {
    localized = getByPath({
      obj: en,
      path: key.toLowerCase(),
      def: key.toLowerCase(),
    });
  }

  let transformed = localized;
  for (const valueKey of Object.keys(values)) {
    transformed = transformed.replaceAll(`{${valueKey}}`, values[valueKey]);
  }

  return transformed;
}
