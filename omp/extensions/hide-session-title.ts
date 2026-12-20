import { basename } from 'node:path';
import type { ExtensionAPI, ExtensionContext } from '@oh-my-pi/pi-coding-agent';

// セッション名変更, 切替時の上書き解除対策
const INTERVAL_MS = 1000;

export default function (pi: ExtensionAPI) {
	let current: ExtensionContext | undefined;
	let timer: NodeJS.Timeout | undefined;

	// omp既定の無題表示と同じ形式
	const apply = () => {
		if (!current) return;
		const name = basename(current.sessionManager.getCwd());
		current.ui.setTitle(name ? `π: ${name}` : 'π');
	};

	const bind = (_event: unknown, ctx: ExtensionContext) => {
		if (ctx.mode !== 'tui' || !ctx.hasUI) return;
		current = ctx;
		apply();
		if (!timer) {
			timer = setInterval(apply, INTERVAL_MS);
			timer.unref();
		}
	};

	pi.on('session_start', bind);
	pi.on('session_switch', bind);
	pi.on('session_shutdown', () => {
		clearInterval(timer);
		timer = undefined;
		current = undefined;
	});
}
