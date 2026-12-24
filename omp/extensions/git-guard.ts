import { execFileSync } from 'node:child_process';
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

const AGENT_ENV_KEYS = ['PI_TOOL_CALL_ID', 'PI_BASH_SESSION', 'PI_TOUCH_ID', 'PI_TOUCH_SOCK', 'OMP_BASH_SESSION'];

function hasOmpAncestor(): boolean {
	if (process.platform === 'win32') return false;
	let pid = process.ppid;
	for (let depth = 0; depth < 16 && pid > 1; depth++) {
		let output: string;
		try {
			output = execFileSync('ps', ['-o', 'ppid=,comm=', '-p', String(pid)], {
				encoding: 'utf8',
				stdio: ['ignore', 'pipe', 'ignore'],
				timeout: 2000,
			}).trim();
		} catch {
			return false;
		}
		const match = /^\s*(\d+)\s+(.+)$/.exec(output);
		if (!match) return false;
		const parentPid = Number(match[1]);
		const command = path.basename(match[2]!.trim());
		if (command === 'omp' || command === 'oh-my-pi') return true;
		if (!Number.isInteger(parentPid) || parentPid === pid) return false;
		pid = parentPid;
	}
	return false;
}

function detectNestedAgentSession(): boolean {
	if (AGENT_ENV_KEYS.some((key) => Boolean(process.env[key]))) return true;
	const owner = process.env.PI_TERMINAL_OWNER_PID;
	if (owner && owner !== String(process.pid)) return true;
	return hasOmpAncestor();
}

const nestedAgentSession = detectNestedAgentSession();

function isMode(value: unknown): value is Mode {
	return value === 'allow' || value === 'confirm' || value === 'deny';
}

function isOmpReadOnly(args: string[]): boolean {
	return args.length > 0 && args.every((arg) => arg === '--version' || arg === '-v' || arg === '--help' || arg === '-h');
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

type ShellSegment = { text: string; start: number };

function splitShellSegments(command: string): string[] {
	return splitShellSegmentsWithRanges(command).map((segment) => segment.text);
}

function splitShellSegmentsWithRanges(command: string): ShellSegment[] {
	const segments: ShellSegment[] = [];
	let current = '';
	let currentStart = 0;
	let quote: string | undefined;
	let escaped = false;
	const push = () => {
		if (current.trim().length > 0) segments.push({ text: current, start: currentStart });
		current = '';
	};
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
			push();
			currentStart = index + 1;
			continue;
		}
		if ((ch === '&' && command[index + 1] === '&') || (ch === '|' && command[index + 1] === '|')) {
			push();
			index++;
			currentStart = index + 1;
			continue;
		}
		if (ch === '|') {
			push();
			currentStart = index + 1;
			continue;
		}
		current += ch;
	}
	push();
	return segments;
}

type ShellToken = { value: string; start: number; end: number };

function tokenizeShell(segment: string): string[] {
	return tokenizeShellTokens(segment, 0).map((token) => token.value);
}

function tokenizeShellTokens(segment: string, baseOffset: number): ShellToken[] {
	const tokens: ShellToken[] = [];
	let token = '';
	let hasToken = false;
	let tokenStart = -1;
	let quote: string | undefined;
	let escaped = false;
	const begin = (index: number) => {
		if (hasToken) return;
		hasToken = true;
		tokenStart = baseOffset + index;
	};
	for (let index = 0; index < segment.length; index++) {
		const ch = segment[index]!;
		if (escaped) {
			if (ch === '\n') {
				escaped = false;
				continue;
			}
			token += ch;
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
			begin(index);
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			begin(index);
			continue;
		}
		if (ch === '#' && !hasToken) break;
		if (/\s/.test(ch)) {
			if (hasToken) {
				tokens.push({ value: token, start: tokenStart, end: baseOffset + index });
				token = '';
				hasToken = false;
				tokenStart = -1;
			}
			continue;
		}
		begin(index);
		token += ch;
		hasToken = true;
	}
	if (hasToken) tokens.push({ value: token, start: tokenStart, end: baseOffset + segment.length });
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
	if (name === 'omp') return isOmpReadOnly(args) ? 'read' : 'write';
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
			if (!isOmpReadOnly(executable.args)) return 'write';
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

type ArgRange = { start: number; end: number };

function parseCall(code: string, openParenIndex: number): { raw: string; args: string[]; argRanges: ArgRange[] } | undefined {
	let depth = 0;
	let quote: string | undefined;
	let escaped = false;
	let argStart = openParenIndex + 1;
	const args: string[] = [];
	const argRanges: ArgRange[] = [];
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
				argRanges.push({ start: argStart, end: index });
				return { raw: code.slice(openParenIndex, index + 1), args, argRanges };
			}
			continue;
		}
		if (ch === ',' && depth === 1) {
			args.push(code.slice(argStart, index));
			argRanges.push({ start: argStart, end: index });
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
	if (hasUnparsedCall && /\b(?:git|gh|omp)\b/.test(code)) return 'write';
	return 'read';
}

type TextEdit = { start: number; end: number; text: string };
type CommitMessageTarget = { message: string; rewrite: (message: string) => string };
type CommitApproval = { message: string; revise: (message: string) => Record<string, unknown> };
type GateResult = { block: true; reason: string } | { input: Record<string, unknown> } | undefined;
type ShellCommitPartKind = 'separate' | 'inline-long' | 'inline-short' | 'file' | 'file-inline';
type ShellCommitPart = {
	optionStart: number;
	optionEnd: number;
	valueStart: number;
	valueEnd: number;
	value: string;
	kind: ShellCommitPartKind;
};

function applyEdits(text: string, edits: TextEdit[]): string {
	const sorted = [...edits].sort((a, b) => b.start - a.start);
	let revised = text;
	for (const edit of sorted) revised = revised.slice(0, edit.start) + edit.text + revised.slice(edit.end);
	return revised;
}

function shellQuote(value: string): string {
	if (value.length === 0) return "''";
	if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) return value;
	return `'${value.replace(/'/g, "'\\''")}'`;
}

function readMessageFile(token: ShellToken): string | undefined {
	if (token.value === '-') return undefined;
	const file = token.value.replace(/^~(?=[/\\]|$)/, () => os.homedir());
	try {
		return fs.readFileSync(path.resolve(file), 'utf8');
	} catch {
		return undefined;
	}
}

function rewriteShellCommit(command: string, parts: ShellCommitPart[], edited: string): string {
	const edits: TextEdit[] = [];
	const quoted = shellQuote(edited);
	parts.forEach((part, index) => {
		if (index === 0) {
			if (part.kind === 'separate') {
				edits.push({ start: part.valueStart, end: part.valueEnd, text: quoted });
			} else if (part.kind === 'inline-long') {
				edits.push({ start: part.valueStart, end: part.valueEnd, text: quoted });
			} else if (part.kind === 'inline-short') {
				edits.push({ start: part.optionStart, end: part.optionEnd, text: `-m ${quoted}` });
			} else if (part.kind === 'file') {
				edits.push({ start: part.optionStart, end: part.valueEnd, text: `-m ${quoted}` });
			} else {
				edits.push({ start: part.optionStart, end: part.optionEnd, text: `-m ${quoted}` });
			}
			return;
		}
		if (part.kind === 'separate') {
			edits.push({ start: part.valueStart, end: part.valueEnd, text: "''" });
		} else if (part.kind === 'inline-long') {
			edits.push({ start: part.optionStart, end: part.optionEnd, text: "--message=''" });
		} else if (part.kind === 'inline-short') {
			edits.push({ start: part.optionStart, end: part.optionEnd, text: "-m ''" });
		} else if (part.kind === 'file') {
			edits.push({ start: part.optionStart, end: part.valueEnd, text: '' });
		} else {
			edits.push({ start: part.optionStart, end: part.optionEnd, text: '' });
		}
	});
	return applyEdits(command, edits);
}

function extractShellCommit(command: string): CommitMessageTarget | undefined {
	for (const segment of splitShellSegmentsWithRanges(command)) {
		const tokens = tokenizeShellTokens(segment.text, segment.start);
		if (tokens.length === 0) continue;
		let execIndex = 0;
		while (execIndex < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[execIndex]!.value)) execIndex++;
		if (execIndex >= tokens.length || executableName(tokens[execIndex]!.value) !== 'git') continue;
		const args = tokens.slice(execIndex + 1);
		if (classifyGit(args.map((token) => token.value)) !== 'write') continue;
		let argIndex = 0;
		while (argIndex < args.length) {
			const value = args[argIndex]!.value;
			if (value === '--') {
				argIndex++;
				break;
			}
			if (!value.startsWith('-') || value === '-') break;
			if (value.includes('=')) {
				argIndex++;
				continue;
			}
			argIndex += GIT_OPTIONS_WITH_VALUE[value] === true ? 2 : 1;
		}
		if (argIndex >= args.length || args[argIndex]!.value !== 'commit') continue;
		const commitArgs = args.slice(argIndex + 1);
		const parts: ShellCommitPart[] = [];
		for (let index = 0; index < commitArgs.length; index++) {
			const token = commitArgs[index]!;
			const raw = command.slice(token.start, token.end);
			if (token.value === '-m' || token.value === '--message') {
				const valueToken = commitArgs[index + 1];
				if (!valueToken) continue;
				parts.push({
					optionStart: token.start,
					optionEnd: token.end,
					valueStart: valueToken.start,
					valueEnd: valueToken.end,
					value: valueToken.value,
					kind: 'separate',
				});
				index++;
				continue;
			}
			if (token.value === '-F' || token.value === '--file') {
				const valueToken = commitArgs[index + 1];
				if (!valueToken) continue;
				const content = readMessageFile(valueToken);
				if (content === undefined) continue;
				parts.push({
					optionStart: token.start,
					optionEnd: token.end,
					valueStart: valueToken.start,
					valueEnd: valueToken.end,
					value: content,
					kind: 'file',
				});
				index++;
				continue;
			}
			if (token.value.startsWith('--message=') && raw.startsWith('--message=')) {
				parts.push({
					optionStart: token.start,
					optionEnd: token.end,
					valueStart: token.start + '--message='.length,
					valueEnd: token.end,
					value: token.value.slice('--message='.length),
					kind: 'inline-long',
				});
				continue;
			}
			if (token.value.startsWith('--file=') && raw.startsWith('--file=')) {
				const content = readMessageFile({ ...token, value: token.value.slice('--file='.length) });
				if (content === undefined) continue;
				parts.push({
					optionStart: token.start,
					optionEnd: token.end,
					valueStart: token.start,
					valueEnd: token.end,
					value: content,
					kind: 'file-inline',
				});
				continue;
			}
			if (token.value.startsWith('-F') && token.value.length > 2 && raw.startsWith('-F')) {
				const content = readMessageFile({ ...token, value: token.value.slice(2) });
				if (content === undefined) continue;
				parts.push({
					optionStart: token.start,
					optionEnd: token.end,
					valueStart: token.start,
					valueEnd: token.end,
					value: content,
					kind: 'file-inline',
				});
				continue;
			}
			if (/^-[A-Za-z]*m$/.test(token.value) && token.value !== '-m') {
				const valueToken = commitArgs[index + 1];
				if (!valueToken) continue;
				parts.push({
					optionStart: token.start,
					optionEnd: token.end,
					valueStart: valueToken.start,
					valueEnd: valueToken.end,
					value: valueToken.value,
					kind: 'separate',
				});
				index++;
				continue;
			}
			if (token.value.startsWith('-m') && token.value.length > 2 && raw.startsWith('-m')) {
				parts.push({
					optionStart: token.start,
					optionEnd: token.end,
					valueStart: token.start + 2,
					valueEnd: token.end,
					value: token.value.slice(2),
					kind: 'inline-short',
				});
			}
		}
		if (parts.length === 0) continue;
		const message = parts.map((part) => part.value).join('\n\n');
		return { message, rewrite: (edited) => rewriteShellCommit(command, parts, edited) };
	}
	return undefined;
}

type ArgvCommitPart = { index: number; value: string; kind: 'separate' | 'inline' };
type ArgvCommitTarget = { message: string; rewrite: (message: string) => string[] };

function extractArgvCommit(argv: string[]): ArgvCommitTarget | undefined {
	if (argv.length === 0 || executableName(argv[0]!) !== 'git') return undefined;
	const args = argv.slice(1);
	if (classifyGit(args) !== 'write') return undefined;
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
		index += GIT_OPTIONS_WITH_VALUE[token] === true ? 2 : 1;
	}
	if (index >= args.length || args[index] !== 'commit') return undefined;
	const parts: ArgvCommitPart[] = [];
	for (let position = index + 1; position < args.length; position++) {
		const token = args[position]!;
		if (token === '-m' || token === '--message') {
			const value = args[position + 1];
			if (value === undefined) continue;
			parts.push({ index: position + 1, value, kind: 'separate' });
			position++;
			continue;
		}
		if (token.startsWith('--message=')) {
			parts.push({ index: position, value: token.slice('--message='.length), kind: 'inline' });
			continue;
		}
		if (/^-[A-Za-z]*m$/.test(token) && token !== '-m') {
			const value = args[position + 1];
			if (value === undefined) continue;
			parts.push({ index: position + 1, value, kind: 'separate' });
			position++;
			continue;
		}
		if (token.startsWith('-m') && token.length > 2) {
			parts.push({ index: position, value: token.slice(2), kind: 'inline' });
		}
	}
	if (parts.length === 0) return undefined;
	const message = parts.map((part) => part.value).join('\n\n');
	return {
		message,
		rewrite: (edited) => {
			const next = [...argv];
			parts.forEach((part, partIndex) => {
				const value = partIndex === 0 ? edited : '';
				const absolute = 1 + part.index;
				next[absolute] = part.kind === 'separate' ? value : `--message=${value}`;
			});
			return next;
		},
	};
}

function trimmedArgument(code: string, range: ArgRange): { start: number; end: number; text: string } | undefined {
	const raw = code.slice(range.start, range.end);
	const leading = raw.length - raw.trimStart().length;
	const trailing = raw.length - raw.trimEnd().length;
	if (leading + trailing >= raw.length) return undefined;
	const start = range.start + leading;
	const end = range.end - trailing;
	return { start, end, text: code.slice(start, end) };
}

function extractEvalCommit(code: string): CommitMessageTarget | undefined {
	const directPattern = /\bcommit\s*(?:\.\s*draft\s*\([^)]*\))?\s*\.\s*commit\s*\(/g;
	let match: RegExpExecArray | null;
	while ((match = directPattern.exec(code)) !== null) {
		const openParen = match.index + match[0].length - 1;
		const call = parseCall(code, openParen);
		if (!call) continue;
		const firstRange = call.argRanges[0];
		if (!firstRange) continue;
		const arg = trimmedArgument(code, firstRange);
		if (!arg) continue;
		const message = parseStringLiteral(arg.text);
		if (message === undefined) continue;
		return {
			message,
			rewrite: (edited) => applyEdits(code, [{ start: arg.start, end: arg.end, text: JSON.stringify(edited) }]),
		};
	}
	const templatePatterns = [
		/(?<![.\w$])(sh)\s*`((?:\\[\s\S]|[^\\`])*)`/g,
		/(Bun\s*\.\s*\$)\s*`((?:\\[\s\S]|[^\\`])*)`/g,
	];
	for (const pattern of templatePatterns) {
		let templateMatch: RegExpExecArray | null;
		while ((templateMatch = pattern.exec(code)) !== null) {
			const body = templateMatch[2] ?? '';
			if (body.includes('${')) continue;
			const target = extractShellCommit(decodeEscapes(body));
			if (!target) continue;
			const expressionStart = templateMatch.index;
			const expressionEnd = expressionStart + templateMatch[0].length;
			const prefix = templateMatch[1]!;
			return {
				message: target.message,
				rewrite: (edited) =>
					applyEdits(code, [
						{
							start: expressionStart,
							end: expressionEnd,
							text: `${prefix}(${JSON.stringify(target.rewrite(edited))})`,
						},
					]),
			};
		}
	}
	const callPatterns: { pattern: RegExp; kind: string }[] = [
		{ pattern: /(?<![.\w$])sh\s*\(/g, kind: 'sh' },
		{ pattern: /\bos\s*\.\s*system\s*\(/g, kind: 'os.system' },
		{ pattern: /\bsubprocess\s*\.\s*(?:run|Popen|call|check_output|check_call)\s*\(/g, kind: 'subprocess' },
		{ pattern: /\bchild_process\s*\.\s*(execFile|exec|spawn)\s*\(/g, kind: 'child_process' },
	];
	for (const { pattern, kind } of callPatterns) {
		let callMatch: RegExpExecArray | null;
		while ((callMatch = pattern.exec(code)) !== null) {
			const openParen = callMatch.index + callMatch[0].length - 1;
			const call = parseCall(code, openParen);
			if (!call) continue;
			const firstRange = call.argRanges[0];
			if (!firstRange) continue;
			const arg = trimmedArgument(code, firstRange);
			if (!arg) continue;
			const stringValue = parseStringLiteral(arg.text);
			if (stringValue !== undefined) {
				if (arg.text.startsWith('`') && arg.text.includes('${')) continue;
				const target = extractShellCommit(stringValue);
				if (target) {
					return {
						message: target.message,
						rewrite: (edited) =>
							applyEdits(code, [{ start: arg.start, end: arg.end, text: JSON.stringify(target.rewrite(edited)) }]),
					};
				}
			}
			const array = parseArrayLiteral(arg.text);
			if (array) {
				const target = extractArgvCommit(array);
				if (target) {
					return {
						message: target.message,
						rewrite: (edited) =>
							applyEdits(code, [
								{ start: arg.start, end: arg.end, text: JSON.stringify(target.rewrite(edited)) },
							]),
					};
				}
			}
			if (kind === 'child_process' && stringValue !== undefined) {
				const secondRange = call.argRanges[1];
				if (!secondRange) continue;
				const secondArg = trimmedArgument(code, secondRange);
				if (!secondArg) continue;
				const arrayArg = parseArrayLiteral(secondArg.text);
				if (!arrayArg || executableName(stringValue) !== 'git') continue;
				const target = extractArgvCommit([stringValue, ...arrayArg]);
				if (!target) continue;
				return {
					message: target.message,
					rewrite: (edited) =>
						applyEdits(code, [
							{
								start: secondArg.start,
								end: secondArg.end,
								text: JSON.stringify(target.rewrite(edited).slice(1)),
							},
						]),
				};
			}
		}
	}
	return undefined;
}

function summarize(label: string): string {
	const line = label.split('\n').find((part) => part.trim().length > 0) ?? '';
	const text = line.trim();
	return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

function isProcServicePath(value: unknown): value is string {
	return typeof value === 'string' && /^proc:\/\/[^/?#]+\/?$/.test(value);
}

const STATUS_HOOK = Symbol.for('omp.git-guard.status-hook');
type StatusState = { gitGuard: Mode; smartApprove: string };
type BadgeColors = { bg: number; fg: number };

const GIT_GUARD_BADGES: Record<Mode, BadgeColors> = {
	allow: { bg: 114, fg: 235 },
	confirm: { bg: 204, fg: 235 },
	deny: { bg: 210, fg: 235 },
};
const SMART_APPROVE_BADGES: Record<string, BadgeColors> = {
	auto: { bg: 117, fg: 235 },
	interactive: { bg: 250, fg: 235 },
	off: { bg: 239, fg: 252 },
};
const DEFAULT_BADGE: BadgeColors = { bg: 250, fg: 235 };

function renderBadges(gitGuard: Mode, smartApprove: string): string {
	const left = GIT_GUARD_BADGES[gitGuard] ?? DEFAULT_BADGE;
	const right = SMART_APPROVE_BADGES[smartApprove] ?? DEFAULT_BADGE;
	const pad = '\u00a0';
	return (
		`\x1b[0m\x1b[38;5;${left.bg}m▐` +
		`\x1b[48;5;${left.bg}m\x1b[38;5;${left.fg}m\x1b[1m${pad}git-guard ${gitGuard}${pad}` +
		`\x1b[48;5;${right.bg}m\x1b[38;5;${right.fg}m${pad}smart-approve ${smartApprove}${pad}` +
		`\x1b[49m\x1b[38;5;${right.bg}m▌\x1b[0m`
	);
}

export default function (pi: ExtensionAPI) {
	const configPath = resolveConfigPath();
	const sessions = new Map<string, Mode>();
	const statusState: StatusState = { gitGuard: 'confirm', smartApprove: 'interactive' };

	function readSmartApproveMode(): string {
		try {
			const raw = JSON.parse(fs.readFileSync(path.join(path.dirname(configPath), 'smart-approve.json'), 'utf8')) as {
				mode?: unknown;
				enabled?: unknown;
			};
			if (raw?.enabled === false) return 'off';
			return raw?.mode === 'auto' || raw?.mode === 'interactive' ? raw.mode : 'interactive';
		} catch {
			return 'interactive';
		}
	}

	statusState.smartApprove = readSmartApproveMode();

	function renderStatus(ctx: ExtensionContext): void {
		ctx.ui?.setStatus?.('git-guard', renderBadges(statusState.gitGuard, statusState.smartApprove));
		ctx.ui?.setStatus?.('smart-approve-mode', undefined);
	}

	Reflect.set(globalThis, STATUS_HOOK, (ctx: ExtensionContext, value: unknown): void => {
		statusState.smartApprove = typeof value === 'string' && value.trim().length > 0 ? value : 'off';
		renderStatus(ctx);
	});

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
		statusState.gitGuard = mode;
		renderStatus(ctx);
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

	async function gate(
		ctx: ExtensionContext,
		summary: string,
		commit?: CommitApproval,
		shellCommand?: string,
	): Promise<GateResult> {
		if (nestedAgentSession) {
			return { block: true, reason: 'Git/GitHub write blocked by git-guard: nested agent session' };
		}
		const mode = modeFor(ctx);
		if (mode === 'allow') return undefined;
		if (mode === 'deny') {
			return { block: true, reason: `Git/GitHub write blocked by git-guard (mode=deny): ${summary}` };
		}
		if (!ctx.hasUI || (typeof ctx.ui?.confirm !== 'function' && typeof ctx.ui?.approve !== 'function')) {
			return { block: true, reason: 'Git/GitHub write requires approval, but no interactive UI is available' };
		}
		if (commit && typeof ctx.ui?.editor === 'function') {
			const edited = await ctx.ui.editor('Git/GitHub commit', commit.message, undefined, { promptStyle: true });
			if (edited === undefined) return { block: true, reason: 'Git/GitHub write was not approved by the user' };
			if (edited.trim().length === 0) return { block: true, reason: 'Commit message cannot be empty' };
			if (edited !== commit.message) return { input: commit.revise(edited) };
			return undefined;
		}
		const detail = commit ? `${summary}\n\nCommit message:\n${commit.message}` : summary;
		if (typeof ctx.ui?.approve === 'function') {
			const promptText = `Git/GitHub write\n${detail}`;
			const answer = await ctx.ui.approve(
				{ full: promptText, compact: promptText, ...(shellCommand ? { shellCommand } : {}) },
				{ approval: true },
			);
			if (answer === 'deny') return { block: true, reason: 'Git/GitHub write was not approved by the user' };
			return undefined;
		}
		const approved = await ctx.ui.confirm('Git/GitHub write', detail, { approval: true });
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
			const target = extractShellCommit(command);
			const commit = target
				? { message: target.message, revise: (edited: string) => ({ ...input, command: target.rewrite(edited) }) }
				: undefined;
			return gate(ctx, summarize(command), commit, command);
		}
		if (event.toolName === 'eval') {
			const code = input.code;
			if (typeof code !== 'string' || classifyEvalCode(code) !== 'write') return;
			const target = extractEvalCommit(code);
			const commit = target
				? { message: target.message, revise: (edited: string) => ({ ...input, code: target.rewrite(edited) }) }
				: undefined;
			return gate(ctx, summarize(code), commit);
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
			const target = extractShellCommit(content) ?? extractEvalCommit(content);
			const commit = target
				? { message: target.message, revise: (edited: string) => ({ ...input, content: target.rewrite(edited) }) }
				: undefined;
			const shellCommand = classifyShellCommand(content) === 'write' ? content : undefined;
			return gate(ctx, summarize(content), commit, shellCommand);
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
