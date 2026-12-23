import type { ExtensionAPI, ExtensionContext } from '@oh-my-pi/pi-coding-agent';

const GIT_OPTIONS_WITH_VALUE: Record<string, true> = {
	'-C': true,
	'-c': true,
	'--git-dir': true,
	'--work-tree': true,
	'--namespace': true,
	'--exec-path': true,
	'--config-env': true,
};
const EVAL_COMMIT = /(?:\.\s*commit\s*\(|commit\s*\.\s*commit\s*\(|\bgit\s+commit\b)/;

function isGitCommit(command: string): boolean {
	for (const segment of command.split(/&&|\|\||[;|\n]/)) {
		const tokens = segment.trim().split(/\s+/);
		for (let i = 0; i < tokens.length; i++) {
			const token = tokens[i]!;
			if (token !== 'git' && !token.endsWith('/git')) continue;
			let j = i + 1;
			while (j < tokens.length && tokens[j]!.startsWith('-')) {
				j += GIT_OPTIONS_WITH_VALUE[tokens[j]!] === true ? 2 : 1;
			}
			if (tokens[j] !== 'commit') continue;
			if (segment.includes('--dry-run') || segment.includes('--help') || segment.includes(' -h')) return false;
			return true;
		}
	}
	return false;
}

function commitSubject(code: string): string | undefined {
	const match = /\.\s*commit\s*\(\s*(["'`])((?:\\.|(?!\1).)*)\1/.exec(code);
	return match?.[2];
}

function summarize(label: string): string {
	const line = label.split('\n').find((part) => part.trim().length > 0) ?? '';
	const text = line.trim();
	return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

export default function (pi: ExtensionAPI) {
	pi.on('tool_call', async (event, ctx: ExtensionContext) => {
		let subject: string | undefined;
		if (event.toolName === 'bash') {
			const command = event.input.command;
			if (typeof command !== 'string' || !isGitCommit(command)) return;
			subject = summarize(command);
		} else if (event.toolName === 'eval') {
			const code = event.input.code;
			if (typeof code !== 'string' || !EVAL_COMMIT.test(code)) return;
			const title = commitSubject(code);
			subject = title ? summarize(title) : 'eval commit';
		} else {
			return;
		}

		if (!ctx.hasUI || typeof ctx.ui.confirm !== 'function') {
			return { block: true, reason: 'Commit requires user approval, but no interactive UI is available' };
		}
		const approved = await ctx.ui.confirm('Commit', subject ?? 'Commit changes?', {
			approval: true,
		});
		if (!approved) return { block: true, reason: 'Commit was not approved by the user' };
	});
}
