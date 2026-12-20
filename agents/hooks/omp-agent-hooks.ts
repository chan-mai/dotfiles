import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { ExtensionAPI } from '@oh-my-pi/pi-coding-agent';

// Claude Code形式の入力で共通hook実行
const HOOKS = join(homedir(), 'dotfiles/agents/hooks');

// Claude Code hook規約の差し戻しコード
const BLOCK = 2;

type HookResult = { code: number; stderr: string };
type EditSnapshot = { path?: string; oldText?: string; newText?: string };
type EditDetails = EditSnapshot & { perFileResults?: EditSnapshot[] };

function run(command: string, script: string, payload: unknown, cwd: string, timeout: number): Promise<HookResult> {
	return new Promise(done => {
		const child = spawn(command, [join(HOOKS, script)], { cwd, timeout, stdio: ['pipe', 'ignore', 'pipe'] });
		let stderr = '';
		child.stderr.setEncoding('utf8');
		child.stderr.on('data', chunk => {
			stderr += chunk;
		});
		child.stdin.on('error', () => {});
		child.on('error', () => done({ code: -1, stderr: '' }));
		child.on('close', code => done({ code: code ?? -1, stderr: stderr.trim() }));
		child.stdin.end(JSON.stringify(payload));
	});
}

function editPayloads(toolName: string, input: Record<string, unknown>, details: unknown, cwd: string): Record<string, unknown>[] {
	if (toolName === 'write') {
		const { path, content } = input;
		if (typeof path !== 'string' || typeof content !== 'string') return [];
		return [{ tool_name: 'Write', tool_input: { file_path: resolve(cwd, path), content } }];
	}
	if (toolName !== 'edit' || !details) return [];
	const d = details as EditDetails;
	return (d.perFileResults?.length ? d.perFileResults : [d])
		.filter(s => typeof s.path === 'string' && typeof s.newText === 'string')
		.map(s => ({
			tool_name: 'Edit',
			tool_input: { file_path: resolve(cwd, s.path!), old_string: s.oldText ?? '', new_string: s.newText },
		}));
}

export default function (pi: ExtensionAPI) {
	pi.on('input', async (_event, ctx) => {
		await run('bash', 'review-snapshot.sh', {}, ctx.cwd, 10_000);
	});

	pi.on('tool_result', async (event, ctx) => {
		if (event.isError) return;
		const messages: string[] = [];
		for (const payload of editPayloads(event.toolName, event.input, event.details, ctx.cwd)) {
			const r = await run('python3', 'check-comment.py', { hook_event_name: 'PostToolUse', cwd: ctx.cwd, ...payload }, ctx.cwd, 10_000);
			if (r.code === BLOCK && r.stderr) messages.push(r.stderr);
		}
		if (messages.length > 0) return { additionalContext: messages.join('\n') };
	});

	pi.on('session_stop', async (event, ctx) => {
		const payload = { hook_event_name: 'Stop', session_id: event.session_id, cwd: ctx.cwd, stop_hook_active: event.stop_hook_active };
		const r = await run('python3', 'check-style.py', payload, ctx.cwd, 60_000);
		if (r.code === BLOCK && r.stderr) return { decision: 'block', reason: r.stderr };
	});
}
