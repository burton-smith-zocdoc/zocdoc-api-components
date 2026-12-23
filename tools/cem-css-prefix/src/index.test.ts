import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createProgramFromTsConfig,
  type Plugin,
  type ProgramContext,
  type ProgramResult,
} from '@wc-toolkit/cem-generator';
import * as ast from 'tsrs/ast';
import * as is from 'tsrs/ast/is';
import { cssPrefixPlugin } from './index.ts';

// The manifest shape afterGenerate receives, derived from the Plugin interface so this
// test needs no direct dependency on `custom-elements-manifest/schema` (a phantom dep
// nested inside cem-generator, not resolvable from this package under tsc).
type CemPackage = Parameters<NonNullable<Plugin['afterGenerate']>>[0];

// The plugin only reads the manifest, but `afterGenerate` is handed the run's program context,
// so the tests pass a real one, over an empty project.
let program: ProgramResult;
let context: ProgramContext;
beforeAll(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cem-css-prefix-'));
  fs.writeFileSync(path.join(dir, 'c.ts'), 'export {};');
  fs.writeFileSync(
    path.join(dir, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { noLib: true }, files: ['c.ts'] })
  );
  program = createProgramFromTsConfig(path.join(dir, 'tsconfig.json'));
  context = { typescript: { ...ast, ...is }, program: program.program, checker: program.checker };
});
afterAll(() => program.dispose());

// Build a minimal CemPackage the afterGenerate hook can mutate. `null` cssProperties
// on the second declaration reproduces the probe's observed emitted shape.
const manifest = (): CemPackage =>
  ({
    schemaVersion: '2.1.0',
    modules: [
      {
        kind: 'javascript-module',
        path: 'x.ts',
        declarations: [
          {
            kind: 'class',
            name: 'ZdButton',
            tagName: 'zd-button',
            cssParts: [{ name: 'base' }, { name: '${name}' }],
            cssProperties: [{ name: '--button-bg' }, { name: '--zd-already' }],
          },
          // Reproduces `"cssProperties": null` seen in the probe smoke test.
          { kind: 'class', name: 'ZdBare', tagName: 'zd-bare', cssProperties: null },
        ],
      },
    ],
  }) as unknown as CemPackage;

describe('cssPrefixPlugin', () => {
  it('prefixes custom properties but leaves part names as the template writes them', () => {
    const m = manifest();
    // Invoke the real hook directly — cssPrefixPlugin returns a Plugin with afterGenerate.
    cssPrefixPlugin({ prefix: 'zd' }).afterGenerate?.(m, context);
    const decl = (m.modules[0].declarations as any[])[0];
    expect(decl.cssParts[0].name).toBe('base');
    expect(decl.cssProperties[0].name).toBe('--zd-button-bg');
  });

  it('drops a part name the template scan read from an interpolation', () => {
    const m = manifest();
    cssPrefixPlugin({ prefix: 'zd' }).afterGenerate?.(m, context);
    const decl = (m.modules[0].declarations as any[])[0];
    expect(decl.cssParts.map((p: { name: string }) => p.name)).toEqual(['base']);
  });

  it('does not double-prefix already-prefixed names', () => {
    const m = manifest();
    cssPrefixPlugin({ prefix: 'zd' }).afterGenerate?.(m, context);
    expect((m.modules[0].declarations as any[])[0].cssProperties[1].name).toBe('--zd-already');
  });

  it('tolerates null/absent cssProperties without throwing', () => {
    const m = manifest();
    expect(() => cssPrefixPlugin({ prefix: 'zd' }).afterGenerate?.(m, context)).not.toThrow();
  });
});
