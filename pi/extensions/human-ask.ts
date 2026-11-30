import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';

// authorizerChainで指定する名前
const LINK_NAME = 'human-ask';
const READY_CHANNEL = 'permissions:ready';
const SERVICES_KEY = Symbol.for('@gotgenes/pi-permission-system:session-services');

type Verdict =
	| { kind: 'allow' }
	| { kind: 'deny'; reason?: string }
	| { kind: 'defer' }
	| { kind: 'allow_units'; units: readonly string[] };
type AskingUnit = { command: string; matchedPattern?: string };
type Details = {
	command?: string;
	payload?: { matchedPattern?: string | null };
	accessIntent?: { surface?: string; askingUnits?: readonly AskingUnit[] };
};
type Service = {
	registerAuthorizer(name: string, authorize: (details: Details) => Promise<Verdict>): () => void;
};

function isExplicit(pattern: string | null | undefined): boolean {
	return !!pattern && pattern !== '*' && !pattern.startsWith('<');
}

function explicitUnits(details: Details): AskingUnit[] {
	if (details.accessIntent?.surface !== 'bash') return [];
	const units = details.accessIntent.askingUnits;
	if (units) return units.filter(u => isExplicit(u.matchedPattern));
	const pattern = details.payload?.matchedPattern;
	return pattern && isExplicit(pattern) ? [{ command: details.command ?? '', matchedPattern: pattern }] : [];
}

export default function (pi: ExtensionAPI) {
	let ctx: ExtensionContext | undefined;
	const disposers = new Map<string, () => void>();

	pi.on('session_start', (_event, c) => {
		ctx = c;
	});

	pi.on('session_shutdown', () => {
		for (const dispose of disposers.values()) dispose();
		disposers.clear();
		ctx = undefined;
	});

	pi.events.on(READY_CHANNEL, event => {
		const sessionId = (event as { sessionId?: unknown } | undefined)?.sessionId;
		if (typeof sessionId !== 'string' || disposers.has(sessionId)) return;
		const services = (globalThis as Record<symbol, unknown>)[SERVICES_KEY] as Map<string, Service> | undefined;
		const service = services?.get(sessionId);
		if (!service) return;
		const authorize = async (details: Details): Promise<Verdict> => {
			const units = explicitUnits(details);
			if (units.length === 0) return { kind: 'defer' };
			const reason = 'explicit ask rule requires human approval';
			if (!ctx?.hasUI) return { kind: 'deny', reason };
			const message = units.map(u => `${u.command}\n  rule: ${u.matchedPattern}`).join('\n');
			if (!(await ctx.ui.confirm('Allow command?', message))) return { kind: 'deny', reason };
			const rest = details.accessIntent?.askingUnits?.length ?? units.length;
			return rest > units.length ? { kind: 'allow_units', units: units.map(u => u.command) } : { kind: 'allow' };
		};
		try {
			disposers.set(sessionId, service.registerAuthorizer(LINK_NAME, authorize));
		} catch (error) {
			ctx?.ui.notify(`human-ask: ${error instanceof Error ? error.message : String(error)}`, 'warning');
		}
	});
}
