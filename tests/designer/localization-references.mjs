import fs from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'acorn';

export const computedLocalizationPrefixes = [
  'countries.',
  'languages.',
  'statistics.title.',
  'statistics.device_type.',
  'media.galleries.designer.title.',
  'media.files.details.types.',
  'design.menus.designer.type_',
];

export function canonicalKey(key) {
  return key.includes('.') ? key : key.replaceAll('-', '.');
}

function staticStringValues(node, constants, visited = new Set()) {
  if (!node) return null;

  if (node.type === 'Literal' && typeof node.value === 'string') return new Set([node.value]);

  if (node.type === 'Identifier') {
    if (!constants.has(node.name) || visited.has(node.name)) return null;
    const nextVisited = new Set(visited);
    nextVisited.add(node.name);
    return staticStringValues(constants.get(node.name), constants, nextVisited);
  }

  if (node.type === 'TemplateLiteral') {
    let values = new Set(['']);
    for (let index = 0; index < node.quasis.length; index += 1) {
      const quasi = node.quasis[index].value.cooked;
      if (quasi === null) return null;
      values = new Set([...values].map((value) => `${value}${quasi}`));
      if (index < node.expressions.length) {
        const substitutions = staticStringValues(node.expressions[index], constants, visited);
        if (!substitutions || values.size * substitutions.size > 64) return null;
        values = new Set([...values].flatMap((value) => [...substitutions].map((substitution) => `${value}${substitution}`)));
      }
    }
    return values;
  }

  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const left = staticStringValues(node.left, constants, visited);
    const right = staticStringValues(node.right, constants, visited);
    if (!left || !right || left.size * right.size > 64) return null;
    return new Set([...left].flatMap((first) => [...right].map((second) => `${first}${second}`)));
  }

  if (node.type === 'ConditionalExpression') {
    const consequent = staticStringValues(node.consequent, constants, visited);
    const alternate = staticStringValues(node.alternate, constants, visited);
    if (!consequent || !alternate || consequent.size + alternate.size > 64) return null;
    return new Set([...consequent, ...alternate]);
  }

  return null;
}

function walk(node, visit, parent = null) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit, parent);
    return;
  }
  if (typeof node.type !== 'string') return;
  visit(node, parent);
  for (const [key, value] of Object.entries(node)) {
    if (key !== 'loc' && key !== 'start' && key !== 'end') walk(value, visit, node);
  }
}

function constBindings(ast) {
  const declarations = new Map();
  walk(ast, (node, parent) => {
    if (node.type !== 'VariableDeclarator' || !node.init || node.id.type !== 'Identifier' || parent?.kind !== 'const') return;
    const existing = declarations.get(node.id.name) ?? [];
    existing.push(node.init);
    declarations.set(node.id.name, existing);
  });

  return new Map([...declarations]
    .filter(([, values]) => values.length === 1)
    .map(([name, values]) => [name, values[0]]));
}

function keyProperty(argument) {
  if (argument?.type !== 'ObjectExpression') return null;
  return argument.properties.find((property) => property.type === 'Property'
    && ((property.key.type === 'Identifier' && property.key.name === 'key')
      || (property.key.type === 'Literal' && property.key.value === 'key')))?.value ?? null;
}

function dynamicPrefix(expression) {
  if (expression?.type === 'TemplateLiteral') {
    const prefix = expression.quasis[0]?.value.cooked ?? '';
    return prefix ? canonicalKey(prefix) : null;
  }
  if (expression?.type === 'BinaryExpression' && expression.operator === '+') {
    const left = expression.left;
    if (left.type === 'Literal' && typeof left.value === 'string') return canonicalKey(left.value);
    if (left.type === 'TemplateLiteral' && left.expressions.length === 0) {
      return canonicalKey(left.quasis[0]?.value.cooked ?? '');
    }
  }
  return null;
}

export function scanLocalizationInvocations(source, filePath = '<source>') {
  const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
  const constants = constBindings(ast);
  const invocations = [];

  walk(ast, (node) => {
    if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.callee.name !== 'localize') return;
    const expression = keyProperty(node.arguments[0]);
    const resolved = staticStringValues(expression, constants);
    const keys = resolved ? [...new Set([...resolved].map(canonicalKey))] : [];
    invocations.push({
      keys,
      hasKeyProperty: Boolean(expression),
      expression: expression ? source.slice(expression.start, expression.end) : '<missing key property>',
      prefix: keys.length ? null : dynamicPrefix(expression),
      location: `${filePath}:${node.loc.start.line}`,
      line: node.loc.start.line,
    });
  });

  return invocations;
}

async function sourceFiles(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(fullPath);
    return /\.(?:html|gohtml|js)$/.test(entry.name) ? [fullPath] : [];
  }));
  return nested.flat();
}

function addReference(references, key, location, source) {
  references.push({ key, location, source });
}

export async function collectDesignerLocalizationReferences(repoRoot, dictionaries = []) {
  const files = [
    ...(await sourceFiles(path.join(repoRoot, 'static/designer/templates'))),
    ...(await sourceFiles(path.join(repoRoot, 'static/designer/js'))),
    path.join(repoRoot, 'web/tmpl/designer.gohtml'),
  ];
  const references = [];
  const dynamicInvocations = [];
  let invocationCount = 0;

  for (const file of files.sort()) {
    const source = await fs.readFile(file, 'utf8');
    const relativePath = path.relative(repoRoot, file);

    if (file.endsWith('.js')) {
      const invocations = scanLocalizationInvocations(source, relativePath);
      invocationCount += invocations.length;
      for (const invocation of invocations) {
        if (!invocation.keys.length) {
          dynamicInvocations.push(invocation);
          continue;
        }
        for (const key of invocation.keys) addReference(references, key, invocation.location, 'localize call');
      }
    }

    for (const match of source.matchAll(/\bx-localize:([\w.-]+)/g)) {
      const localizedAttribute = match[1];
      const modifier = ['title', 'placeholder', 'picker', 'html'].find((name) => localizedAttribute.endsWith(`.${name}`));
      const rawKey = modifier ? localizedAttribute.slice(0, -modifier.length - 1) : localizedAttribute;
      const line = source.slice(0, match.index).split('\n').length;
      addReference(references, canonicalKey(rawKey), `${relativePath}:${line}`, 'x-localize directive');
    }

    if (file.endsWith('.html')) {
      const diagramPattern = /<cms-(?:line-diagram|world-map|pie-diagram|sparkline)\b([\s\S]*?)>/g;
      for (const diagram of source.matchAll(diagramPattern)) {
        for (const attribute of diagram[1].matchAll(/(?:^|\s)(?:name|empty)=["']([^"']+)["']/g)) {
          const line = source.slice(0, diagram.index).split('\n').length;
          addReference(references, canonicalKey(attribute[1]), `${relativePath}:${line}`, 'diagram attribute');
        }
      }
    }
  }

  const dictionaryKeys = new Set(dictionaries.flatMap((dictionary) => Object.keys(dictionary)));
  for (const prefix of computedLocalizationPrefixes) {
    for (const key of dictionaryKeys) {
      if (key.startsWith(prefix)) addReference(references, key, `computed family ${prefix}`, `computed key family ${prefix}`);
    }
  }
  for (const invocation of dynamicInvocations) {
    if (!invocation.prefix) continue;
    for (const key of dictionaryKeys) {
      if (key.startsWith(invocation.prefix)) addReference(references, key, invocation.location, `computed key family ${invocation.prefix}`);
    }
  }

  return { references, dynamicInvocations, invocationCount };
}