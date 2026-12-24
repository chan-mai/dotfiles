import original from './index.js';

const STATUS_HOOK = Symbol.for('omp.git-guard.status-hook');

function wrapContext(ctx) {
	const ui = ctx.ui;
	if (!ui || typeof ui.setStatus !== 'function') return ctx;
	const wrappedUi = new Proxy(ui, {
		get(target, property) {
			if (property === 'setStatus') {
				return (key, value) => {
					if (key === 'smart-approve-mode') {
						const hook = globalThis[STATUS_HOOK];
						if (typeof hook === 'function') {
							hook(ctx, value);
							return;
						}
					}
					return target.setStatus(key, value);
				};
			}
			const value = Reflect.get(target, property, target);
			return typeof value === 'function' ? value.bind(target) : value;
		},
	});
	return Object.create(ctx, { ui: { value: wrappedUi, enumerable: true, configurable: true } });
}

function wrapPi(pi) {
	return new Proxy(pi, {
		get(target, property) {
			if (property === 'on') {
				return (event, handler) => target.on(event, (payload, ctx) => handler(payload, wrapContext(ctx)));
			}
			if (property === 'registerCommand') {
				return (name, command) =>
					target.registerCommand(name, {
						...command,
						handler: (args, ctx) => command.handler(args, wrapContext(ctx)),
					});
			}
			const value = Reflect.get(target, property, target);
			return typeof value === 'function' ? value.bind(target) : value;
		},
	});
}

export default function (pi) {
	original(wrapPi(pi));
}
