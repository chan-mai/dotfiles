import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext, ToolCallEvent } from '@oh-my-pi/pi-coding-agent';

type Mode = 'allow' | 'confirm' | 'deny';
type Verdict = 'read' | 'write';
type EvalCallVerdict = Verdict | 'unparsed';

const MODES: readonly Mode[] = ['allow', 'confirm', 'deny'];
const COMPLETIONS = [
	'status',
	'mode',
	'mode allow',
	'mode confirm',
	'mode deny',
	'mode allow --persist',
	'mode confirm --persist',
	'mode deny --persist',
];

const GIT_READ_COMMANDS: Record<string, true> = {
	status: true,
	diff: true,
	log: true,
	show: true,
	grep: true,
	describe: true,
	shortlog: true,
	'range-diff': true,
	'format-patch': true,
	archive: true,
	blame: true,
	annotate: true,
	'count-objects': true,
	diagnose: true,
	difftool: true,
	fsck: true,
	gitweb: true,
	help: true,
	'merge-tree': true,
	'show-branch': true,
	'verify-commit': true,
	'verify-tag': true,
	version: true,
	whatchanged: true,
	'cat-file': true,
	cherry: true,
	'diff-files': true,
	'diff-index': true,
	'diff-pairs': true,
	'diff-tree': true,
	'for-each-ref': true,
	'get-tar-commit-id': true,
	'last-modified': true,
	'ls-files': true,
	'ls-remote': true,
	'ls-tree': true,
	'merge-base': true,
	'name-rev': true,
	'pack-redundant': true,
	repo: true,
	'rev-list': true,
	'rev-parse': true,
	'show-index': true,
	'show-ref': true,
	'unpack-file': true,
	var: true,
	'verify-pack': true,
	'fast-export': true,
};

const GIT_OPTIONS_WITH_VALUE: Record<string, true> = {
	'-C': true,
	'-c': true,
	'--git-dir': true,
	'--work-tree': true,
	'--namespace': true,
	'--exec-path': true,
	'--config-env': true,
};

const GH_ALWAYS_READ: Record<string, true> = {
	browse: true,
	status: true,
	search: true,
	help: true,
	completion: true,
	version: true,
	ruleset: true,
	attestation: true,
	org: true,
};

const GH_SUBCOMMAND_READ: Record<string, Record<string, true>> = {
	auth: { status: true, token: true },
	config: { get: true, list: true },
	issue: { list: true, status: true, view: true },
	pr: { list: true, status: true, checks: true, diff: true, view: true },
	repo: { list: true, view: true, gitignore: true, license: true, 'read-dir': true, 'read-file': true },
	release: { list: true, view: true, download: true, verify: true, 'verify-asset': true },
	gist: { list: true, view: true },
	label: { list: true },
	secret: { list: true },
	'ssh-key': { list: true },
	'gpg-key': { list: true },
	cache: { list: true },
	workflow: { list: true, view: true },
	run: { list: true, view: true, watch: true, download: true },
	project: { list: true, view: true, 'field-list': true, 'item-list': true },
	discussion: { list: true, view: true },
	codespace: { list: true, view: true, logs: true, code: true, jupyter: true },
	skill: { list: true, preview: true, search: true },
	extension: { list: true, search: true },
	alias: { list: true },
	'agent-task': { list: true, view: true },
	event: { listen: true },
};

const GITHUB_WRITE_OPS: Record<string, true> = {
	pr_create: true,
	pr_update: true,
	pr_push: true,
	pr_checkout: true,
};

function isMode(value: unknown): value is Mode {
	return value === 'allow' || value === 'confirm' || value === 'deny';
}

function resolveConfigPath(): string {
	const dir = process.env.PI_CODING_AGENT_DIR?.trim();
	if (dir) return path.join(dir.replace(/^~(?=[/\\]|$)/, () => os.homedir()), 'git-guard.json');
	return path.join(os.homedir(), '.omp', 'agent', 'git-guard.json');
}

function sessionKey(ctx: ExtensionContext): string {
	try {
		const manager = ctx.sessionManager as { getSessionId?: () => unknown } | undefined;
		const id = manager?.getSessionId?.();
		if (typeof id === 'string' && id.trim()) return id.trim();
	} catch {}
	return 'default';
}

function isDryRun(args: string[]): boolean {
	return args.some((arg) => arg === '--dry-run' || arg.startsWith('--dry-run='));
}

function nonOptionArgs(args: string[]): string[] {
	return args.filter((arg) => !arg.startsWith('-'));
}

function classifyGitConfig(args: string[]): Verdict {
	const write = args.some(
		(arg) =>
			arg === 'set' ||
			arg === 'unset' ||
			arg === 'add' ||
			arg === 'rename' ||
			arg === 'remove' ||
			arg === '--unset' ||
			arg.startsWith('--unset-') ||
			arg === '--add' ||
			arg === '--replace-all' ||
			arg === '--rename-section' ||
			arg === '--remove-section' ||
			arg === '--edit' ||
			arg === '-e',
	);
	if (write) return 'write';
	const read = args.some(
		(arg) =>
			arg === 'list' || arg === 'get' || arg === '--list' || arg === '-l' || arg.startsWith('--get'),
	);
	if (read) return 'read';
	return nonOptionArgs(args).length >= 2 ? 'write' : 'read';
}

function classifyGitBranch(args: string[]): Verdict {
	if (args.some((arg) => arg === '-d' || arg === '-D' || arg === '-m' || arg === '-M' || arg === '-c' || arg === '-C' || arg === '--edit-description')) {
		return 'write';
	}
	if (args.some((arg) => arg === '--list' || arg === '-l' || arg === '--show-current')) return 'read';
	return nonOptionArgs(args).length > 0 ? 'write' : 'read';
}

function classifyGitTag(args: string[]): Verdict {
	if (args.some((arg) => arg === '-d' || arg === '--delete')) return 'write';
	if (args.some((arg) => arg === '-l' || arg === '--list' || arg === '-v' || arg === '--verify' || /^-n\d*$/.test(arg))) {
		return 'read';
	}
	return nonOptionArgs(args).length > 0 ? 'write' : 'read';
}

function classifyGitRemote(args: string[]): Verdict {
	if (args.length === 0) return 'read';
	if (args.every((arg) => arg === '-v' || arg === '--verbose')) return 'read';
	if (args.some((arg) => arg === 'show' || arg === 'get-url')) return 'read';
	return 'write';
}

function classifyGit(args: string[]): Verdict {
	if (isDryRun(args)) return 'read';
	let index = 0;
	while (index < args.length) {
		const token = args[index]!;
		if (token === '--') {
			index++;
			break;
		}
		if (!token.startsWith('-') || token === '-') break;
		if (token.includes('=')) {
			index++;
			continue;
		}
		if (GIT_OPTIONS_WITH_VALUE[token] === true) {
			index += 2;
			continue;
		}
		index++;
	}
	if (index >= args.length) return 'read';
	const command = args[index]!;
	const rest = args.slice(index + 1);
	if (GIT_READ_COMMANDS[command] === true) return 'read';
	switch (command) {
		case 'config':
			return classifyGitConfig(rest);
		case 'branch':
			return classifyGitBranch(rest);
		case 'tag':
			return classifyGitTag(rest);
		case 'remote':
			return classifyGitRemote(rest);
		case 'stash':
			return rest.some((arg) => arg === 'list' || arg === 'show') ? 'read' : 'write';
		case 'notes':
			return rest.length === 0 || rest.some((arg) => arg === 'list' || arg === 'show') ? 'read' : 'write';
		case 'submodule':
			if (rest.length === 0) return 'read';
			if (rest.includes('foreach')) return 'write';
			return rest.some((arg) => arg === 'status' || arg === 'summary') ? 'read' : 'write';
		case 'worktree':
			return rest.includes('list') ? 'read' : 'write';
		case 'sparse-checkout':
			return rest.some((arg) => arg === 'list' || arg === 'check-rules') ? 'read' : 'write';
		case 'bisect':
			return rest.some((arg) => arg === 'visualize' || arg === 'view' || arg === 'log' || arg === 'terms' || arg === 'help')
				? 'read'
				: 'write';
		case 'rerere':
			return rest.length === 0 || rest.some((arg) => arg === 'diff' || arg === 'status' || arg === 'remaining')
				? 'read'
				: 'write';
		case 'bundle':
			return rest.some((arg) => arg === 'verify' || arg === 'list-heads') ? 'read' : 'write';
		case 'maintenance':
			return rest.includes('is-needed') ? 'read' : 'write';
		case 'scalar':
			return rest.includes('list') ? 'read' : 'write';
		case 'apply':
			return rest.some((arg) => arg === '--stat' || arg === '--numstat' || arg === '--summary' || arg === '--check')
				? 'read'
				: 'write';
		case 'hash-object':
			return rest.some((arg) => arg === '-w' || /^-[^-]*w/.test(arg)) ? 'write' : 'read';
		case 'symbolic-ref': {
			if (rest.some((arg) => arg === '--delete' || arg === '-d')) return 'write';
			return nonOptionArgs(rest).length >= 2 ? 'write' : 'read';
		}
		case 'commit-graph':
		case 'multi-pack-index':
			return rest.includes('verify') ? 'read' : 'write';
		case 'merge-file':
			return rest.some((arg) => arg === '-p' || arg === '--stdout') ? 'read' : 'write';
		case 'replace':
			return rest.length === 0 || rest.some((arg) => arg === '-l' || arg === '--list') ? 'read' : 'write';
		case 'reflog':
			return rest.some((arg) => arg === 'expire' || arg === 'delete') ? 'write' : 'read';
		case 'rebase':
			return rest.length === 1 && (rest[0] === '--show-current-patch' || rest[0]!.startsWith('--show-current-patch='))
				? 'read'
				: 'write';
		default:
			return 'write';
	}
}

function classifyGhApi(args: string[]): Verdict {
	let method: string | undefined;
	let hasField = false;
	for (let index = 0; index < args.length; index++) {
		const token = args[index]!;
		if (token === '--method' || token === '-X') {
			const value = args[index + 1];
			if (value === undefined) return 'write';
			method = value.toUpperCase();
			index++;
			continue;
		}
		if (token.startsWith('--method=')) {
			method = token.slice('--method='.length).toUpperCase();
			continue;
		}
		if (token.startsWith('-X') && token.length > 2) {
			method = token.slice(2).toUpperCase();
			continue;
		}
		if (
			token === '-f' ||
			token === '-F' ||
			(token.startsWith('-f') && !token.startsWith('--')) ||
			(token.startsWith('-F') && !token.startsWith('--')) ||
			token === '--raw-field' ||
			token === '--field' ||
			token === '--input' ||
			token.startsWith('--raw-field=') ||
			token.startsWith('--field=') ||
			token.startsWith('--input=')
		) {
			hasField = true;
		}
	}
	if (method !== undefined) return method === 'GET' || method === 'HEAD' ? 'read' : 'write';
	return hasField ? 'write' : 'read';
}

function classifyGh(args: string[]): Verdict {
	if (isDryRun(args)) return 'read';
	if (args.length === 0) return 'write';
	const command = args[0]!;
	if (GH_ALWAYS_READ[command] === true) return 'read';
	if (command === 'api') return classifyGhApi(args.slice(1));
	const readSubcommands = GH_SUBCOMMAND_READ[command];
	if (!readSubcommands) return 'write';
	const subcommand = args[1];
	return subcommand !== undefined && readSubcommands[subcommand] === true ? 'read' : 'write';
}

function splitShellSegments(command: string): string[] {
	const segments: string[] = [];
	let current = '';
	let quote: string | undefined;
	let escaped = false;
	for (let index = 0; index < command.length; index++) {
		const ch = command[index]!;
		if (escaped) {
			current += ch;
			escaped = false;
			continue;
		}
		if (quote !== undefined) {
			current += ch;
			if (ch === '\\' && quote === '"') {
				escaped = true;
				continue;
			}
			if (ch === quote) quote = undefined;
			continue;
		}
		if (ch === '\\') {
			current += ch;
			escaped = true;
			continue;
		}
		if (ch === '"' || ch === "'") {
			quote = ch;
			current += ch;
			continue;
		}
		if (ch === '\n' || ch === ';') {
			segments.push(current);
			current = '';
			continue;
		}
		if ((ch === '&' && command[index + 1] === '&') || (ch === '|' && command[index + 1] === '|')) {
			segments.push(current);
			current = '';
			index++;
			continue;
		}
		if (ch === '|') {
			segments.push(current);
			current = '';
			continue;
		}
		current += ch;
	}
	segments.push(current);
	return segments.filter((segment) => segment.trim().length > 0);
}

function tokenizeShell(segment: string): string[] {
	const tokens: string[] = [];
	let token = '';
	let hasToken = false;
	let quote: string | undefined;
	let escaped = false;
	for (let index = 0; index < segment.length; index++) {
		const ch = segment[index]!;
		if (escaped) {
			if (ch === '\n') {
				escaped = false;
				continue;
			}
			token += ch;
			hasToken = true;
			escaped = false;
			continue;
		}
		if (quote !== undefined) {
			if (ch === quote) {
				quote = undefined;
				hasToken = true;
				continue;
			}
			if (quote === '"' && ch === '\\') {
				escaped = true;
				hasToken = true;
				continue;
			}
			token += ch;
			hasToken = true;
			continue;
		}
		if (ch === '\\') {
			escaped = true;
			hasToken = true;
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			hasToken = true;
			continue;
		}
		if (ch === '#' && !hasToken) break;
		if (/\s/.test(ch)) {
			if (hasToken) {
				tokens.push(token);
				token = '';
				hasToken = false;
			}
			continue;
		}
		token += ch;
		hasToken = true;
	}
	if (hasToken) tokens.push(token);
	return tokens;
}

function executableName(token: string): string {
	const slash = token.lastIndexOf('/');
	return slash === -1 ? token : token.slice(slash + 1);
}

function commandExecutable(tokens: string[]): { name: string; args: string[] } | undefined {
	let index = 0;
	while (index < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[index]!)) index++;
	if (index >= tokens.length) return undefined;
	return { name: executableName(tokens[index]!), args: tokens.slice(index + 1) };
}

function classifyArgv(argv: string[]): Verdict {
	if (argv.length === 0) return 'read';
	if (isDryRun(argv)) return 'read';
	const name = executableName(argv[0]!);
	const args = argv.slice(1);
	if (name === 'git') return classifyGit(args);
	if (name === 'gh') return classifyGh(args);
	if (name === 'omp') return args[0] === 'commit' ? 'write' : 'read';
	return 'read';
}

function classifyShellCommand(command: string): Verdict {
	for (const segment of splitShellSegments(command)) {
		const tokens = tokenizeShell(segment);
		if (tokens.length === 0) continue;
		if (isDryRun(tokens)) continue;
		const executable = commandExecutable(tokens);
		if (!executable) continue;
		if (executable.name === 'git') {
			if (classifyGit(executable.args) === 'write') return 'write';
		} else if (executable.name === 'gh') {
			if (classifyGh(executable.args) === 'write') return 'write';
		} else if (executable.name === 'omp') {
			if (executable.args[0] === 'commit') return 'write';
		}
	}
	return 'read';
}

function decodeEscapeChar(ch: string): string {
	switch (ch) {
		case 'n':
			return '\n';
		case 'r':
			return '\r';
		case 't':
			return '\t';
		case 'b':
			return '\b';
		case 'f':
			return '\f';
		case 'v':
			return '\v';
		case '0':
			return '\0';
		default:
			return ch;
	}
}

function decodeEscapes(text: string): string {
	let result = '';
	let escaped = false;
	for (const ch of text) {
		if (escaped) {
			result += decodeEscapeChar(ch);
			escaped = false;
			continue;
		}
		if (ch === '\\') {
			escaped = true;
			continue;
		}
		result += ch;
	}
	if (escaped) result += '\\';
	return result;
}

function parseStringLiteral(expr: string): string | undefined {
	const trimmed = expr.trim();
	if (!trimmed) return undefined;
	let pos = 0;
	let raw = false;
	const prefix = /^[rRbBuUfF]{0,2}/.exec(trimmed)?.[0] ?? '';
	const afterPrefix = trimmed[prefix.length];
	if (prefix && afterPrefix !== undefined && (afterPrefix === '"' || afterPrefix === "'" || afterPrefix === '`')) {
		pos += prefix.length;
		raw = /[rR]/.test(prefix);
	}
	const quote = trimmed[pos];
	if (quote !== '"' && quote !== "'" && quote !== '`') return undefined;
	let content = '';
	let escaped = false;
	for (let index = pos + 1; index < trimmed.length; index++) {
		const ch = trimmed[index]!;
		if (escaped) {
			content += raw ? `\\${ch}` : decodeEscapeChar(ch);
			escaped = false;
			continue;
		}
		if (ch === '\\') {
			escaped = true;
			continue;
		}
		if (ch === quote) {
			if (trimmed.slice(index + 1).trim() !== '') return undefined;
			return content;
		}
		content += ch;
	}
	return undefined;
}

function splitTopLevel(text: string, separator: string): string[] {
	const parts: string[] = [];
	let start = 0;
	let depth = 0;
	let quote: string | undefined;
	let escaped = false;
	for (let index = 0; index < text.length; index++) {
		const ch = text[index]!;
		if (escaped) {
			escaped = false;
			continue;
		}
		if (quote !== undefined) {
			if (ch === '\\') {
				escaped = true;
				continue;
			}
			if (ch === quote) quote = undefined;
			continue;
		}
		if (ch === "'" || ch === '"' || ch === '`') {
			quote = ch;
			continue;
		}
		if (ch === '(' || ch === '[' || ch === '{') {
			depth++;
			continue;
		}
		if (ch === ')' || ch === ']' || ch === '}') {
			depth--;
			continue;
		}
		if (ch === separator && depth === 0) {
			parts.push(text.slice(start, index));
			start = index + 1;
		}
	}
	parts.push(text.slice(start));
	return parts;
}

function parseArrayLiteral(expr: string): string[] | undefined {
	const trimmed = expr.trim();
	if (!trimmed) return undefined;
	const open = trimmed[0];
	const close = open === '[' ? ']' : open === '(' ? ')' : undefined;
	if (!close || trimmed[trimmed.length - 1] !== close) return undefined;
	const values: string[] = [];
	for (const part of splitTopLevel(trimmed.slice(1, -1), ',')) {
		if (!part.trim()) continue;
		const value = parseStringLiteral(part);
		if (value === undefined) return undefined;
		values.push(value);
	}
	return values;
}

function parseCall(code: string, openParenIndex: number): { raw: string; args: string[] } | undefined {
	let depth = 0;
	let quote: string | undefined;
	let escaped = false;
	let argStart = openParenIndex + 1;
	const args: string[] = [];
	for (let index = openParenIndex; index < code.length; index++) {
		const ch = code[index]!;
		if (escaped) {
			escaped = false;
			continue;
		}
		if (quote !== undefined) {
			if (ch === '\\') {
				escaped = true;
				continue;
			}
			if (ch === quote) quote = undefined;
			continue;
		}
		if (ch === "'" || ch === '"' || ch === '`') {
			quote = ch;
			continue;
		}
		if (ch === '(' || ch === '[' || ch === '{') {
			depth++;
			continue;
		}
		if (ch === ')' || ch === ']' || ch === '}') {
			depth--;
			if (depth === 0 && ch === ')') {
				args.push(code.slice(argStart, index));
				return { raw: code.slice(openParenIndex, index + 1), args };
			}
			continue;
		}
		if (ch === ',' && depth === 1) {
			args.push(code.slice(argStart, index));
			argStart = index + 1;
		}
	}
	return undefined;
}

function classifyEvalCall(kind: string, functionName: string | undefined, args: string[]): EvalCallVerdict {
	const values = args.map((arg) => arg.trim()).filter((arg) => arg.length > 0);
	if (values.length === 0) return 'read';
	if (kind === 'child_process') {
		const fn = functionName ?? '';
		if (fn === 'exec') {
			const command = parseStringLiteral(values[0]!);
			if (command !== undefined) return classifyShellCommand(command);
			const array = parseArrayLiteral(values[0]!);
			if (array !== undefined && array.length > 0) return classifyArgv(array);
			return 'unparsed';
		}
		const file = parseStringLiteral(values[0]!);
		const array = values[1] !== undefined ? parseArrayLiteral(values[1]!) : undefined;
		if (file !== undefined && array !== undefined) return classifyArgv([file, ...array]);
		if (file !== undefined && values[1] === undefined) return classifyShellCommand(file);
		if (array !== undefined) return classifyArgv(array);
		return 'unparsed';
	}
	const first = values[0]!;
	const command = parseStringLiteral(first);
	if (command !== undefined) return classifyShellCommand(command);
	const array = parseArrayLiteral(first);
	if (array !== undefined && array.length > 0) return classifyArgv(array);
	for (const value of values) {
		const keyword = /^(?:args|command|cmd)\s*=\s*([\s\S]+)$/.exec(value);
		if (!keyword) continue;
		const keywordString = parseStringLiteral(keyword[1]!);
		if (keywordString !== undefined) return classifyShellCommand(keywordString);
		const keywordArray = parseArrayLiteral(keyword[1]!);
		if (keywordArray !== undefined && keywordArray.length > 0) return classifyArgv(keywordArray);
	}
	return 'unparsed';
}

function classifyEvalCode(code: string): Verdict {
	if (/\bcommit\s*(?:\.\s*draft\s*\([^)]*\))?\s*\.\s*commit\s*\(/.test(code)) return 'write';
	let hasUnparsedCall = false;
	const templatePatterns = [
		/(?<![.\w$])sh\s*`((?:\\[\s\S]|[^\\`])*)`/g,
		/Bun\s*\.\s*\$\s*`((?:\\[\s\S]|[^\\`])*)`/g,
	];
	for (const pattern of templatePatterns) {
		let match: RegExpExecArray | null;
		while ((match = pattern.exec(code)) !== null) {
			if (classifyShellCommand(decodeEscapes(match[1] ?? '')) === 'write') return 'write';
		}
	}
	const callPatterns: { pattern: RegExp; kind: string }[] = [
		{ pattern: /(?<![.\w$])sh\s*\(/g, kind: 'sh' },
		{ pattern: /\bos\s*\.\s*system\s*\(/g, kind: 'os.system' },
		{ pattern: /\bsubprocess\s*\.\s*(?:run|Popen|call|check_output|check_call)\s*\(/g, kind: 'subprocess' },
		{ pattern: /\bchild_process\s*\.\s*(execFile|exec|spawn)\s*\(/g, kind: 'child_process' },
	];
	for (const { pattern, kind } of callPatterns) {
		let match: RegExpExecArray | null;
		while ((match = pattern.exec(code)) !== null) {
			const openParen = code.indexOf('(', match.index);
			if (openParen === -1) {
				hasUnparsedCall = true;
				continue;
			}
			const call = parseCall(code, openParen);
			if (!call) {
				hasUnparsedCall = true;
				continue;
			}
			const verdict = classifyEvalCall(kind, match[1], call.args);
			if (verdict === 'write') return 'write';
			if (verdict === 'unparsed') hasUnparsedCall = true;
		}
	}
	if (hasUnparsedCall && /\b(?:git|gh)\b|\bomp\s+commit\b/.test(code)) return 'write';
	return 'read';
}

function summarize(label: string): string {
	const line = label.split('\n').find((part) => part.trim().length > 0) ?? '';
	const text = line.trim();
	return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

function isProcServicePath(value: unknown): value is string {
	return typeof value === 'string' && /^proc:\/\/[^/?#]+\/?$/.test(value);
}

export default function (pi: ExtensionAPI) {
	const configPath = resolveConfigPath();
	const sessions = new Map<string, Mode>();

	function readConfiguredMode(): Mode {
		try {
			const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { mode?: unknown };
			return isMode(raw?.mode) ? raw.mode : 'confirm';
		} catch {
			return 'confirm';
		}
	}

	function writeConfiguredMode(mode: Mode): void {
		fs.mkdirSync(path.dirname(configPath), { recursive: true });
		let target = configPath;
		try {
			target = fs.realpathSync(configPath);
		} catch {}
		let data: Record<string, unknown> = {};
		try {
			const raw = JSON.parse(fs.readFileSync(target, 'utf8')) as unknown;
			if (raw && typeof raw === 'object' && !Array.isArray(raw)) data = raw as Record<string, unknown>;
		} catch {}
		data.mode = mode;
		fs.writeFileSync(target, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
	}

	function modeFor(ctx: ExtensionContext): Mode {
		const key = sessionKey(ctx);
		const current = sessions.get(key);
		if (current !== undefined) return current;
		const initial = readConfiguredMode();
		sessions.set(key, initial);
		return initial;
	}

	function updateStatus(ctx: ExtensionContext, mode: Mode): void {
		ctx.ui?.setStatus?.('git-guard', `git-guard: ${mode}`);
	}

	function setSessionMode(ctx: ExtensionContext, mode: Mode): void {
		sessions.set(sessionKey(ctx), mode);
		updateStatus(ctx, mode);
	}

	function initializeSession(ctx: ExtensionContext): void {
		const initial = readConfiguredMode();
		sessions.set(sessionKey(ctx), initial);
		updateStatus(ctx, initial);
	}

	async function gate(ctx: ExtensionContext, summary: string) {
		const mode = modeFor(ctx);
		if (mode === 'allow') return undefined;
		if (mode === 'deny') {
			return { block: true, reason: `Git/GitHub write blocked by git-guard (mode=deny): ${summary}` };
		}
		if (!ctx.hasUI || typeof ctx.ui?.confirm !== 'function') {
			return { block: true, reason: 'Git/GitHub write requires approval, but no interactive UI is available' };
		}
		const approved = await ctx.ui.confirm('Git/GitHub write', summary, { approval: true });
		if (!approved) return { block: true, reason: 'Git/GitHub write was not approved by the user' };
		return undefined;
	}

	pi.on('session_start', (_event: unknown, ctx: ExtensionContext) => {
		initializeSession(ctx);
	});
	pi.on('session_switch', (_event: unknown, ctx: ExtensionContext) => {
		initializeSession(ctx);
	});
	pi.on('session_shutdown', (_event: unknown, ctx: ExtensionContext) => {
		sessions.delete(sessionKey(ctx));
	});

	pi.on('tool_call', async (event: ToolCallEvent, ctx: ExtensionContext) => {
		const input = event.input as Record<string, unknown>;
		if (event.toolName === 'bash') {
			const command = input.command;
			if (typeof command !== 'string' || classifyShellCommand(command) !== 'write') return;
			return gate(ctx, summarize(command));
		}
		if (event.toolName === 'eval') {
			const code = input.code;
			if (typeof code !== 'string' || classifyEvalCode(code) !== 'write') return;
			return gate(ctx, summarize(code));
		}
		if (event.toolName === 'github') {
			const op = input.op;
			if (typeof op !== 'string' || GITHUB_WRITE_OPS[op] !== true) return;
			return gate(ctx, summarize(`github ${op}`));
		}
		if (event.toolName === 'write') {
			const pathValue = input.path;
			const content = input.content;
			if (!isProcServicePath(pathValue) || typeof content !== 'string' || content.trim().length === 0) return;
			if (classifyShellCommand(content) !== 'write' && classifyEvalCode(content) !== 'write') return;
			return gate(ctx, summarize(content));
		}
	});

	pi.registerCommand('git-guard', {
		description: 'Control git/GitHub write operations with allow, confirm, or deny mode',
		getArgumentCompletions: (prefix: string) => {
			const start = prefix.trimStart().toLowerCase().replace(/\s+/g, ' ');
			const items = COMPLETIONS.filter((value) => value.startsWith(start));
			return items.length ? items.map((value) => ({ value, label: value })) : null;
		},
		handler: async (args: string, ctx: ExtensionCommandContext) => {
			const input = String(args ?? '').trim().replace(/\s+/g, ' ');
			const current = modeFor(ctx);
			if (input === '') {
				if (!ctx.hasUI || typeof ctx.ui?.select !== 'function') {
					ctx.ui?.notify?.(`git-guard mode: ${current}`, 'info');
					return;
				}
				const answer = await ctx.ui.select('git-guard mode', [...MODES], {
					initialIndex: MODES.indexOf(current),
				});
				const selected = typeof answer === 'number' ? MODES[answer] : answer;
				if (!isMode(selected)) return;
				setSessionMode(ctx, selected);
				ctx.ui?.notify?.(`git-guard mode set to ${selected}`, 'info');
				return;
			}
			if (input.toLowerCase() === 'status') {
				ctx.ui?.notify?.(`git-guard session: ${current}\ngit-guard persisted: ${readConfiguredMode()}`, 'info');
				return;
			}
			const tokens = input.split(' ');
			if (tokens[0]?.toLowerCase() === 'mode') {
				const modeToken = tokens[1];
				const persist = tokens.length === 3 && tokens[2] === '--persist';
				if (modeToken === undefined || !isMode(modeToken.toLowerCase()) || (tokens.length > 2 && !persist)) {
					ctx.ui?.notify?.(`Invalid git-guard mode: ${modeToken ?? ''}. Use allow, confirm, or deny.`, 'error');
					return;
				}
				const mode = modeToken.toLowerCase() as Mode;
				setSessionMode(ctx, mode);
				if (!persist) {
					ctx.ui?.notify?.(`git-guard mode set to ${mode}`, 'info');
					return;
				}
				try {
					writeConfiguredMode(mode);
					ctx.ui?.notify?.(`git-guard mode set to ${mode} and persisted`, 'info');
				} catch (error) {
					const message = error instanceof Error ? error.message : String(error);
					ctx.ui?.notify?.(`git-guard mode set to ${mode}, but failed to persist: ${message}`, 'warning');
				}
				return;
			}
			ctx.ui?.notify?.('Usage: /git-guard [status | mode <allow|confirm|deny> [--persist]]', 'warning');
		},
	});
}
