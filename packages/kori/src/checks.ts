/* eslint-disable typescript/no-empty-object-type -- `{}` is the identity of the env/req intersections */
// Compile-time checks. A step's return says what it adds: ctx.withReq(x) (adds x), a Response (reject), or nothing
// (side effect only). Branches that add DIFFERENT things give a union (sound: only keys common to every branch are
// readable without narrowing). Errors are reported on the step itself, with a message type.
import { type AddEnv, type AddReq, type MaybePromise, type PTypes, type ReservedReqKey } from './types.js';

/** Compile-time error marker. The message is the property name you see in the error. */
export type KoriTypeError<M extends string, K = never> = { readonly __kori_error__: M; readonly __keys__: K };

// ---- path params: `:id`, `:id?`, `:id{regex}`, `:id{regex}?`
type CleanParam<T extends string> = T extends `${infer N}{${string}` ? N : T extends `${infer N}?` ? N : T;
type ParamRecord<T extends string> = T extends ''
  ? {}
  : T extends `${string}?`
    ? Record<CleanParam<T>, string | undefined>
    : Record<CleanParam<T>, string>;
/** Params of a path. Tail-recursive with an accumulator, so deep prefixes do not hit the depth limit. */
export type PathParams<Path extends string, Acc = {}> = string extends Path
  ? Record<string, string | undefined>
  : Path extends `${string}:${infer Rest}`
    ? Rest extends `${infer Param}/${infer Tail}`
      ? PathParams<`/${Tail}`, Acc & ParamRecord<Param>>
      : Acc & ParamRecord<Rest>
    : Acc;

type IsAny<T> = 0 extends 1 & T ? true : false;
type AllKeys<T> = T extends unknown ? keyof T : never;
type AddedReq<T> = Awaited<T> extends infer U ? (U extends AddReq<infer X> ? X : never) : never;
type AddedEnv<T> = Awaited<T> extends infer U ? (U extends AddEnv<infer X> ? X : never) : never;
type HasNothing<T> = [Extract<Awaited<T>, void | undefined>] extends [never] ? false : true;

type ReqKeysCheck<K, R> = [K & ReservedReqKey] extends [never]
  ? [K & AllKeys<R>] extends [never]
    ? unknown
    : KoriTypeError<'request key already provided in this chain', K & AllKeys<R>>
  : KoriTypeError<'withReq key shadows a built-in request member', K & ReservedReqKey>;
type EnvKeysCheck<K, E> = [K & AllKeys<E>] extends [never]
  ? unknown
  : KoriTypeError<'env key already provided in this chain', K & AllKeys<E>>;

export type StepCheck<T, R> = [AddedReq<T>] extends [never]
  ? unknown
  : HasNothing<T> extends true
    ? KoriTypeError<'a step returns ctx.withReq(...) or a Response on every path, or nothing on every path (side effect only)'>
    : ReqKeysCheck<AllKeys<AddedReq<T>>, R>;
export type StartCheck<T, E> = [AddedEnv<T>] extends [never]
  ? unknown
  : HasNothing<T> extends true
    ? KoriTypeError<'onStart returns ctx.withEnv(...) on every path, or nothing on every path'>
    : EnvKeysCheck<AllKeys<AddedEnv<T>>, E>;

// Branching steps: the additions of all branches are inferred as a UNION, then stored FLAT: keys every branch adds
// are required (value = union of the branches' types); keys only some branches add are optional. Sound, and it keeps
// the accumulated context a flat intersection, which is what lets hundreds of steps type-check without TS2589.
type IsUnion<T, C = T> = T extends unknown ? ([C] extends [T] ? false : true) : never;
type BranchValue<U, K> = U extends unknown ? (K extends keyof U ? U[K] : never) : never;
type Flat<U> = { [K in keyof U & PropertyKey]: BranchValue<U, K> } & {
  [K in Exclude<AllKeys<U>, keyof U>]?: BranchValue<U, K>;
};
type Stored<X> = true extends IsUnion<X> ? Flat<X> : X;
export type ReqOut<T> = [AddedReq<T>] extends [never] ? {} : Stored<AddedReq<T>>;
export type EnvOut<T> = [AddedEnv<T>] extends [never] ? {} : Stored<AddedEnv<T>>;

/** `any` passes every check above (any & X = any), so it is refused through an extra required argument. */
export type NoAny<T> =
  IsAny<T> extends true ? [error: KoriTypeError<'step returns any; annotate its return type'>] : [];
export type StepRet = MaybePromise<AddReq<object> | Response | void | undefined>;
export type StartRet = MaybePromise<AddEnv<object> | void | undefined>;

/** applyPlugin: the chain must have what the plugin needs, and the plugin may not add keys the chain has. */
export type UseCheck<P, E, R> =
  PTypes<P> extends { ne: infer NE; nr: infer NR; ae: infer AE; ar: infer AR }
    ? [E] extends [NE]
      ? [R] extends [NR]
        ? [(AllKeys<AE> & AllKeys<E>) | (AllKeys<AR> & AllKeys<R>)] extends [never]
          ? unknown
          : KoriTypeError<
              'plugin adds a key already provided in this chain',
              (AllKeys<AE> & AllKeys<E>) | (AllKeys<AR> & AllKeys<R>)
            >
        : KoriTypeError<'plugin needs request context this chain lacks', NR>
      : KoriTypeError<'plugin needs env this chain lacks', NE>
    : KoriTypeError<'not a plugin'>;
