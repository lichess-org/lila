import type { Hook, Sort } from './interfaces';

export default class LobbyHooks {
  hooks: Hook[] = [];
  stepHooks: Hook[] = []; // hooks currently on display in the list
  stepping = false;
  myIds: Set<string> = new Set();

  constructor(hooks: Hook[]) {
    this.hooks = hooks;
  }

  count = () => this.hooks.length;

  init = (hook: Hook) => {
    hook.action = this.myIds.has(hook.id) ? 'cancel' : 'join';
    hook.variant = hook.variant || 'standard';
  };

  initAll = () => {
    this.hooks.forEach(this.init);
  };

  flush = () => {
    this.stepHooks = this.hooks.slice(0);
  };

  add = (hook: Hook) => {
    this.init(hook);
    this.hooks.push(hook);
  };

  setAll = (hooks: Hook[]) => {
    this.hooks = hooks;
    this.initAll();
  };

  onCreate = ({ hook }: { hook: Hook }) => {
    this.myIds.add(hook.id);
    this.initAll();
  };

  remove = (id: string) => {
    this.hooks = this.hooks.filter(h => h.id !== id);
    this.stepHooks.forEach(h => {
      if (h.id === id) h.disabled = true;
    });
  };

  syncIds = (ids: string[]) => {
    this.hooks = this.hooks.filter(h => ids.includes(h.id));
  };

  find = (id: string) => this.hooks.find(h => h.id === id);
}

const ratingOrder = (a: Hook, b: Hook) => ((a.rating || 0) > (b.rating || 0) ? -1 : 1);

const timeOrder = (a: Hook, b: Hook) => (a.t < b.t ? -1 : 1);

export const sort = (by: Sort, hooks: Hook[]) => {
  hooks.sort(by === 'time' ? timeOrder : ratingOrder);
};
