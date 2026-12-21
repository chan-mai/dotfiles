import type {
	ExtensionAPI,
	ExtensionContext,
	ExtensionUIDialogOptions,
	ExtensionUISelectItem,
} from '@oh-my-pi/pi-coding-agent';
import { jsx, signal } from '@oh-my-pi/pi-tui';

const INSTALLED = Symbol.for('omp.clickable-approval.installed');

function sharedUiContext(ui: object): object {
	const prototype: unknown = Object.getPrototypeOf(ui);
	return typeof prototype === 'object' && prototype !== null && typeof Reflect.get(prototype, 'select') === 'function'
		? prototype
		: ui;
}

function openPicker(
	ui: {
		custom?: (
			factory: (
				host: unknown,
				theme: unknown,
				keybindings: { matches(key: unknown, action: string): boolean },
				done: (result: string | undefined) => void,
			) => unknown,
			options?: { overlay?: boolean; mouse?: 'click'; signal?: AbortSignal },
		) => Promise<string | undefined>;
	},
	title: string,
	options: ExtensionUISelectItem[],
	dialogOptions?: ExtensionUIDialogOptions,
): Promise<string | undefined> {
	const labels = options.map((option) => (typeof option === 'string' ? option : option.label));
	const details = options.map((option) => (typeof option === 'string' ? undefined : option.description));
	const initial = Math.max(0, Math.min(dialogOptions?.initialIndex ?? 0, Math.max(0, labels.length - 1)));
	const cursor = signal(initial);
	const items = labels.map((label, index) => jsx('item', { label, detail: details[index] }, String(index)));

	return ui.custom!(
		(_host, _theme, keybindings, done) => {
			const finish = (index: number) => {
				if (index >= 0 && index < labels.length) done(labels[index]);
			};
			const move = (delta: number) => {
				if (labels.length === 0) return;
				cursor.set((cursor.peek() + delta + labels.length) % labels.length);
			};
			const onKey = (key: { id: string; kind?: string }) => {
				if (key.kind === 'release') return false;
				if (key.id === 'up') {
					move(-1);
					return true;
				}
				if (key.id === 'down') {
					move(1);
					return true;
				}
				if (key.id === 'enter' || key.id === 'return') {
					finish(cursor.peek());
					return true;
				}
				if (key.id === 'escape' || key.id === 'ctrl+c' || keybindings.matches(key, 'app.interrupt')) {
					done(undefined);
					return true;
				}
				return false;
			};
			return jsx('col', {
				onKey,
				children: [
					jsx('text', { spans: [{ t: title }], wrap: 'word' }, 'title'),
					jsx(
						'list',
						{
							selected: () => String(cursor()),
							max: { lines: 15 },
							empty: 'No options',
							onSelect: (id: string) => finish(Number(id)),
							onActivate: (id: string) => finish(Number(id)),
							children: items,
						},
						'list',
					),
				],
			});
		},
		{ overlay: true, mouse: 'click', signal: dialogOptions?.signal },
	);
}

export default function (pi: ExtensionAPI) {
	function install(_event: unknown, ctx: ExtensionContext) {
		if (!ctx.hasUI || ctx.mode !== 'tui' || !ctx.ui) return;
		const shared = sharedUiContext(ctx.ui);
		if (Reflect.get(shared, INSTALLED) === true) return;
		try {
			Reflect.set(shared, INSTALLED, true);
		} catch {
			return;
		}

		const originalSelect = Reflect.get(shared, 'select');
		if (typeof originalSelect === 'function') {
			Reflect.set(shared, 'select', function (this: object, title: string, options: ExtensionUISelectItem[], dialogOptions?: ExtensionUIDialogOptions) {
				const ui = this as { custom?: unknown };
				if (!dialogOptions?.approval || typeof ui.custom !== 'function') {
					return Reflect.apply(originalSelect, this, [title, options, dialogOptions]);
				}
				return openPicker(ui as Parameters<typeof openPicker>[0], title, options, dialogOptions);
			});
		}

		const originalConfirm = Reflect.get(shared, 'confirm');
		if (typeof originalConfirm === 'function') {
			Reflect.set(shared, 'confirm', function (this: object, title: string, message: string, dialogOptions?: ExtensionUIDialogOptions) {
				const ui = this as { custom?: unknown };
				if (!dialogOptions?.approval || typeof ui.custom !== 'function') {
					return Reflect.apply(originalConfirm, this, [title, message, dialogOptions]);
				}
				return openPicker(ui as Parameters<typeof openPicker>[0], `${title}\n${message}`, ['Yes', 'No'], dialogOptions).then(
					(answer) => answer === 'Yes',
				);
			});
		}
	}

	pi.on('session_start', install);
	pi.on('session_switch', install);
}
