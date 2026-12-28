/* kind like $.data, except simpler */

const makeKey = (key: string) => `lichess-${key}`;

export const get = <A = any>(owner: Element, key: string): A | undefined =>
  (owner as any)[makeKey(key)] as A | undefined;

export const set = (owner: Element, key: string, value: any): void => ((owner as any)[makeKey(key)] = value);
