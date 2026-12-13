// The app value: every verb returns a new node in one shared tree; routes remember the node they were registered on.
import { KoriError } from './errors.js';
import { startApp } from './runtime.js';
import {
  type FreshPlugin,
  type Kori,
  type KoriOptions,
  type KoriServer,
  type RequestSchema,
  type StandardSchema,
} from './types.js';

export type StepKind = 'onRequest' | 'onResponse' | 'onStart' | 'onError';
export type StepFn = (ctx: object, arg?: unknown) => unknown;
/** label: `kind(name)` (plugin steps `plugin.kind(name)`); name = function name or <anonymous file:line:col>. */
export type StepOp = { k: StepKind; fn: StepFn; label: string; where: string; plugin: string | undefined };
export type RouteSpec = {
  handler: StepFn;
  requestSchema?: RequestSchema;
  responseSchema?: Record<string, StandardSchema>;
  meta?: Readonly<Record<string, unknown>>;
};
export type Op =
  | StepOp
  | { k: 'prefix'; path: string; where: string }
  | { k: 'plugin'; name: string; label: string; where: string; nested: boolean }
  | { k: 'route'; method: string; path: string; spec: RouteSpec; where: string; plugin: string | undefined };

export type Node = { parent: Node | undefined; op: Op | undefined; root: Root; used: boolean; prefix: string };
export type RouteRec = { node: Node; method: string; path: string; spec: RouteSpec; where: string };
export type Root = {
  nodes: Node[];
  routes: RouteRec[];
  options: KoriOptions;
  sealed: boolean;
  fallback?: RouteRec;
  ready?: Promise<KoriServer>;
};
type Impl = Record<string, unknown>;
type PluginImpl = { name: string; ops: readonly Op[] };

const fileOf = (line: string | undefined) => /\(?([^()\s]+?):\d+:\d+\)?\s*$/.exec(line ?? '')?.[1];
/** This module's file (src/value.ts, or the bundle), read from the stack once. */
const SELF = fileOf((new Error().stack ?? '').split('\n')[1]);
/** file:line:col of the first stack frame outside this module. */
function callSite(): string {
  const line = (new Error().stack ?? '').split('\n').find((l, i) => i > 0 && fileOf(l) !== SELF) ?? '';
  return /([^/\\\s(]+:\d+:\d+)\)?\s*$/.exec(line)?.[1] ?? '?';
}

/** '/admin' + '/' -> '/admin'; '/v1/' + '/x' -> '/v1/x'; '' + '' -> '/'. */
export const joinPath = (...parts: string[]): string => '/' + parts.join('/').split('/').filter(Boolean).join('/');

const assertOpen = (root: Root, what = 'the chain is sealed') => {
  if (root.sealed) {
    throw new KoriError(`Kori: app already started; ${what}`);
  }
};
function child(parent: Node, op: Op): Node {
  assertOpen(parent.root);
  const prefix = op.k === 'prefix' ? joinPath(parent.prefix, op.path) : parent.prefix;
  const n: Node = { parent, op, root: parent.root, used: false, prefix };
  parent.root.nodes.push(n);
  return n;
}
const markUsed = (node: Node) => {
  for (let c: Node | undefined = node; c; c = c.parent) {
    c.used = true;
  }
};
type RouteOp = Extract<Op, { k: 'route' }>;
function addRoute(node: Node, { method, path, spec, where }: RouteOp) {
  assertOpen(node.root, `cannot add route ${method} ${path}`);
  node.root.routes.push({ node, method, path: joinPath(node.prefix, path), spec, where });
  markUsed(node);
}
const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'options'] as const;

/** The verbs app values and plugins share. `add` returns the value that holds `op`. */
function verbs(add: (op: Op) => Impl, plugin: string | undefined): Impl {
  const v: Impl = {};
  for (const k of ['onStart', 'onRequest', 'onResponse', 'onError'] as const) {
    v[k] = (fn: StepFn) => {
      const where = callSite();
      const label = `${plugin ? plugin + '.' : ''}${k}(${fn.name || `<anonymous ${where}>`})`;
      return add({ k, fn, label, where, plugin });
    };
  }
  for (const m of METHODS) {
    v[m] = (path: string, h: StepFn | RouteSpec) => {
      const spec = typeof h === 'function' ? { handler: h } : h;
      return add({ k: 'route', method: m.toUpperCase(), path, spec, where: callSite(), plugin });
    };
  }
  return v;
}

function scopeAt(node: Node): Impl {
  const s: Impl = {
    ...verbs((op) => (op.k === 'route' ? (addRoute(node, op), s) : scopeAt(child(node, op))), undefined),
    prefix: (path: string) => scopeAt(child(node, { k: 'prefix', path, where: callSite() })),
    applyPlugin: (p: PluginImpl) => scopeAt(replay(p, node, callSite())),
    notFound: (handler: StepFn) => {
      const { root } = node;
      if (root.fallback) {
        throw new KoriError(`Kori: notFound() is already registered at ${root.fallback.where}`);
      }
      assertOpen(root);
      root.fallback = { node, method: '*', path: '*', spec: { handler }, where: callSite() };
      markUsed(node);
      return s;
    },
    ready: () => (node.root.ready ??= startApp(node.root)),
  };
  return s;
}

/** The root value of an app. Every other value is made from it. */
// eslint-disable-next-line typescript/no-empty-object-type -- the empty env and request context
export function createKori(options: KoriOptions = {}): Kori<{}, {}, ''> {
  const root: Root = { nodes: [], routes: [], options, sealed: false };
  const n: Node = { parent: undefined, op: undefined, root, used: false, prefix: '/' };
  root.nodes.push(n);
  return scopeAt(n) as unknown as Kori<{}, {}, ''>; // eslint-disable-line typescript/no-empty-object-type
}

// ---- plugins: an immutable op list, replayed onto the chain that applies it
function replay(p: PluginImpl, onto: Node, where: string): Node {
  let cur = child(onto, { k: 'plugin', name: p.name, label: `applyPlugin(${p.name})`, where, nested: false });
  for (const op of p.ops) {
    if (op.k === 'route') {
      addRoute(cur, op);
    } else {
      cur = child(cur, op);
    }
  }
  return cur;
}

/** A detached chain with the same verbs as an app value; apply it with `value.applyPlugin(plugin)`. */
export function defineKoriPlugin(name: string): FreshPlugin {
  const make = (ops: readonly Op[]): Impl => ({
    ...verbs((op) => make([...ops, op]), name),
    ...{ name, ops, needs: () => make(ops) },
    applyPlugin: (q: PluginImpl) =>
      make([...ops, { k: 'plugin', name: q.name, label: '', where: callSite(), nested: true }, ...q.ops]),
  });
  return make([]) as unknown as FreshPlugin;
}
