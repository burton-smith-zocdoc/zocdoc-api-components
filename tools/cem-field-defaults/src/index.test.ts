import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createProgramFromTsConfig,
  type FileContext,
  type Plugin,
  type ProgramContext,
  type ProgramResult,
} from '@wc-toolkit/cem-generator';
import * as ast from 'tsrs/ast';
import * as is from 'tsrs/ast/is';
import { fieldDefaultsPlugin } from './index.ts';

type CemPackage = Parameters<NonNullable<Plugin['afterGenerate']>>[0];

const SOURCE = `const PAGE_SIZE = 10;
let mutable = 3;
export class ZdThing {
  modal = false;
  patientType: 'new' | 'existing' = 'new';
  pageSize = PAGE_SIZE;
  page = 0;
  label = \`Search\`;
  later = mutable;
  items = [];
  stamped = new Date();
  documented = true;
  static shapes = { provider: 'object', 'page-size': PAGE_SIZE, 2: null };
  nested = { outer: { inner: true } };
  empty = {};
  mixed = { at: new Date() };
  shorthand = { mutable };
  spread = { ...{ a: 1 } };
}`;

/** Compiler servers started by `fileContext`, shut down once the file's tests finish. */
const programs: ProgramResult[] = [];
afterAll(() => {
  for (const program of programs) program.dispose();
});

/**
 * A real checker over a throwaway project on disk, built the way the generator builds its own
 * program, so the plugin reads source exactly as it does during a run.
 */
function fileContext(source: string): FileContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cem-field-defaults-'));
  const files: Record<string, string> = { 'c.ts': source };
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  fs.writeFileSync(
    path.join(dir, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { target: 'es2022', noLib: true }, files: ['c.ts'] })
  );
  const program = createProgramFromTsConfig(path.join(dir, 'tsconfig.json'));
  programs.push(program);
  const sourceFile = program.sourceFiles.find((file) => file.fileName.endsWith('/c.ts'));
  if (!sourceFile) throw new Error('fixture did not compile');
  return {
    filePath: sourceFile.fileName,
    sourceText: source,
    sourceFile,
    checker: program.checker,
    typescript: { ...ast, ...is },
    typeParsing: 'public',
  };
}

/** The run context `afterGenerate` receives, over the most recent fixture's program. */
function programContext(): ProgramContext {
  const program = programs.at(-1);
  if (!program) throw new Error('build a fileContext first');
  return { typescript: { ...ast, ...is }, program: program.program, checker: program.checker };
}

const FIELDS = [
  'modal',
  'patientType',
  'pageSize',
  'page',
  'label',
  'later',
  'items',
  'stamped',
  'documented',
  'shapes',
  'nested',
  'empty',
  'mixed',
  'shorthand',
  'spread',
];

function run(): { members: Record<string, unknown>; attribute: unknown } {
  const m = {
    schemaVersion: '2.1.0',
    modules: [
      {
        kind: 'javascript-module',
        path: 'c.js',
        declarations: [
          {
            kind: 'class',
            name: 'ZdThing',
            members: FIELDS.map((name) => ({
              kind: 'field',
              name,
              // An explicit @default the detector already set.
              ...(name === 'documented' ? { default: 'from-jsdoc' } : {}),
            })),
            attributes: [{ name: 'patient-type', fieldName: 'patientType' }],
          },
        ],
      },
    ],
  } as unknown as CemPackage;
  const plugin = fieldDefaultsPlugin();
  plugin.onFile?.(fileContext(SOURCE));
  plugin.afterGenerate?.(m, programContext());
  const declaration = m.modules[0].declarations?.[0] as {
    members: { name: string; default?: string }[];
    attributes: { default?: string }[];
  };
  return {
    members: Object.fromEntries(declaration.members.map((f) => [f.name, f.default])),
    attribute: declaration.attributes[0].default,
  };
}

describe('fieldDefaultsPlugin', () => {
  it('documents literal initializers, resolving constants with a literal type', () => {
    expect(run().members).toMatchObject({
      modal: 'false',
      patientType: "'new'",
      pageSize: '10',
      page: '0',
      label: "'Search'",
    });
  });

  it('documents object literals built from literals on one line', () => {
    expect(run().members).toMatchObject({
      shapes: "{ provider: 'object', 'page-size': 10, 2: null }",
      nested: '{ outer: { inner: true } }',
      empty: '{}',
    });
  });

  it('leaves out an object literal when any property cannot be stated', () => {
    const { members } = run();
    expect(members.mixed).toBeUndefined();
    expect(members.shorthand).toBeUndefined();
    expect(members.spread).toBeUndefined();
  });

  it('leaves out defaults it cannot state exactly', () => {
    const { members } = run();
    expect(members.later).toBeUndefined();
    expect(members.items).toBeUndefined();
    expect(members.stamped).toBeUndefined();
  });

  it('keeps an explicit @default over the initializer', () => {
    expect(run().members.documented).toBe('from-jsdoc');
  });

  it('puts the default on the attribute that reflects the field', () => {
    expect(run().attribute).toBe("'new'");
  });
});
