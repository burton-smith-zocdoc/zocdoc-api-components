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
import { eventTypesPlugin } from './index.ts';

type CemPackage = Parameters<NonNullable<Plugin['afterGenerate']>>[0];

const SHARED = `export interface ErrorDetail { error: unknown }
export interface TypedEmit<M> { (name: keyof M): void }`;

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cem-event-types-'));
  const files: Record<string, string> = { 'c.ts': source, 'events.ts': SHARED };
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

const COMPONENT = `import type { ErrorDetail, TypedEmit } from './events';
export type { ErrorDetail } from './events';
export interface DoneDetail { id: string }
export interface ZdThingEventMap {
  'thing-done': CustomEvent<DoneDetail>;
  'thing-error': CustomEvent<ErrorDetail>;
  'thing-more': CustomEvent<Record<string, never>>;
}
export class ZdThing { declare protected emit: TypedEmit<ZdThingEventMap>; }`;

const manifest = (events: string[]): CemPackage =>
  ({
    schemaVersion: '2.1.0',
    modules: [
      {
        kind: 'javascript-module',
        path: 'c.js',
        declarations: [
          {
            kind: 'class',
            name: 'ZdThing',
            tagName: 'zd-thing',
            customElement: true,
            events: events.map((name) => ({ name, type: { text: 'Event' } })),
            members: [
              { kind: 'field', name: 'addEventListener' },
              { kind: 'field', name: 'removeEventListener' },
              { kind: 'field', name: 'open' },
            ],
          },
        ],
      },
    ],
  }) as unknown as CemPackage;

function run(source: string, events: string[]): Record<string, string | undefined> {
  const plugin = eventTypesPlugin();
  plugin.onFile?.(fileContext(source));
  const m = manifest(events);
  plugin.afterGenerate?.(m, programContext());
  const declaration = m.modules[0].declarations?.[0] as {
    events: { name: string; type?: { text: string } }[];
  };
  return Object.fromEntries(declaration.events.map((e) => [e.name, e.type?.text]));
}

describe('eventTypesPlugin', () => {
  it('types each documented event from the event map emit is narrowed to', () => {
    expect(run(COMPONENT, ['thing-done', 'thing-error', 'thing-more', 'ready'])).toEqual({
      'thing-done': 'CustomEvent<DoneDetail>',
      'thing-error': 'CustomEvent<ErrorDetail>',
      'thing-more': 'CustomEvent<Record<string, never>>',
      // Inherited, and absent from the map: left as the analyzer found it.
      ready: 'Event',
    });
  });

  it('drops the typed listener overrides, which are typing rather than properties', () => {
    const plugin = eventTypesPlugin();
    plugin.onFile?.(fileContext(COMPONENT));
    const m = manifest(['thing-done', 'thing-error', 'thing-more']);
    plugin.afterGenerate?.(m, programContext());
    const declaration = m.modules[0].declarations?.[0] as { members: { name: string }[] };
    expect(declaration.members.map((member) => member.name)).toEqual(['open']);
  });

  it('throws when a detail type is not exported from the component module', () => {
    const source = COMPONENT.replace("export type { ErrorDetail } from './events';\n", '');
    expect(() => run(source, ['thing-done', 'thing-error', 'thing-more'])).toThrow(
      /'thing-error' carries ErrorDetail, which \S*\/c\.ts does not export/
    );
  });

  it('throws when the map names an event with no @event tag', () => {
    expect(() => run(COMPONENT, ['thing-done', 'thing-error'])).toThrow(
      /emits 'thing-more' but has no @event tag/
    );
  });

  it('leaves a class without a typed emit alone', () => {
    expect(run('export class ZdThing {}', ['thing-done'])).toEqual({ 'thing-done': 'Event' });
  });
});
