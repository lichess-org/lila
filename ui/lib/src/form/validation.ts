const touched = new WeakSet<Element>();
let announcer: HTMLElement | undefined;
let announceTimer: ReturnType<typeof setTimeout> | undefined;
let nextErrorId = 0;

const announce = (message: string): void => {
  if (!announcer) {
    const region = document.createElement('div');
    region.setAttribute('role', 'status');
    region.setAttribute('aria-live', 'polite');
    region.style.cssText =
      'position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden;white-space:nowrap';
    document.body.append(region);
    announcer = region;
  }
  const region = announcer;
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => {
    region.textContent = message;
  }, 500);
};

export function wireFormValidation(form: HTMLFormElement): void {
  const supportsUserInvalid = CSS.supports('selector(:user-invalid)');
  const fields = Array.from(
    form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
      'input:not([type="hidden"]), select, textarea',
    ),
  );

  const createError = (field: HTMLElement): HTMLElement => {
    const span = document.createElement('span');
    span.className = 'error-msg';
    span.id = `form-error-${nextErrorId++}`;
    field.dataset.error = span.id;
    field.after(span);
    return span;
  };

  fields.forEach(field => {
    const existing = field.dataset.error ? document.getElementById(field.dataset.error) : null;
    const error = existing ?? createError(field);
    if (field.getAttribute('aria-invalid') !== 'true') field.setAttribute('aria-invalid', 'false');

    const sync = (force = false): boolean => {
      const invalid =
        !field.validity.valid &&
        (force || (supportsUserInvalid ? field.matches(':user-invalid') : touched.has(field)));
      field.setAttribute('aria-invalid', String(invalid));
      error.textContent = invalid ? field.validationMessage : '';
      const ids = (field.getAttribute('aria-describedby') ?? '')
        .split(/\s+/)
        .filter(id => id.length > 0 && id !== error.id);
      if (invalid) ids.push(error.id);
      if (ids.length) field.setAttribute('aria-describedby', ids.join(' '));
      else field.removeAttribute('aria-describedby');
      return invalid;
    };

    const interact = (): void => {
      touched.add(field);
      const invalid = sync();
      announce(invalid ? field.validationMessage : '');
    };

    field.addEventListener('blur', interact, true);
    field.addEventListener('change', interact, true);
    field.addEventListener('input', () => {
      if (field.validity.valid) sync();
    });
    field.addEventListener(
      'invalid',
      () => {
        sync(true);
      },
      true,
    );
    form.addEventListener('reset', () => {
      setTimeout(() => {
        touched.delete(field);
        sync();
      }, 0);
    });
  });

  form.addEventListener('submit', event => {
    if (!form.noValidate) return;
    const firstInvalid = fields.find(field => !field.validity.valid);
    if (!firstInvalid) return;
    event.preventDefault();
    firstInvalid.reportValidity();
    firstInvalid.focus();
  });
}
