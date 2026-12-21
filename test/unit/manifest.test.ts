// Checks that the files SQLTools and VS Code read agree with each other and with the code.
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '../..');
const json = (f: string) => JSON.parse(readFileSync(join(root, f), 'utf8'));
const pkg = json('package.json');
const schema = json('connection.schema.json');
const ui = json('ui.schema.json');

interface AuthOption {
  properties: { authMethod: { enum: string[] } } & Record<string, unknown>;
  required?: string[];
}
const authOptions: AuthOption[] = schema.dependencies.authMethod.oneOf;
const allFields = new Set([
  ...Object.keys(schema.properties),
  ...authOptions.flatMap((o: AuthOption) => Object.keys(o.properties)),
]);

describe('package.json', () => {
  it('depends on SQLTools', () => {
    assert.ok(pkg.extensionDependencies.includes('mtxr.sqltools'));
  });

  it('starts from the bundled extension entry', () => {
    assert.equal(pkg.main, './out/extension.js');
  });

  it('ships the icons SQLTools shows', () => {
    for (const icon of ['active', 'default', 'inactive']) assert.ok(existsSync(join(root, `icons/${icon}.png`)), icon);
  });
});

describe('connection form', () => {
  it('has a branch for every authentication method', () => {
    const branches = authOptions.map((o: AuthOption) => o.properties.authMethod.enum[0]).sort();
    assert.deepEqual(branches, [...schema.properties.authMethod.enum].sort());
  });

  it('asks for exactly the fields the driver reads', () => {
    const driverSource = readFileSync(join(root, 'src/ls/driver.ts'), 'utf8');
    const options = driverSource.match(/interface DriverOptions \{([^}]*)\}/)![1];
    const optionNames = [...options.matchAll(/^\s*(\w+)\??:/gm)].map((m) => m[1]).sort();
    assert.deepEqual([...allFields].sort(), optionNames);
  });

  it('orders every field', () => {
    assert.deepEqual([...ui['ui:order']].sort(), [...allFields].sort());
  });

  it('requires credentials for the access key method', () => {
    const accessKey = authOptions.find((o: AuthOption) => o.properties.authMethod.enum[0] === 'Access key');
    assert.deepEqual(accessKey?.required?.sort(), ['accessKeyId', 'secretAccessKey']);
  });

  it('masks secrets', () => {
    assert.equal(ui.secretAccessKey['ui:widget'], 'password');
    assert.equal(ui.sessionToken['ui:widget'], 'password');
  });
});
