import { defineOxlintConfig } from '@chan-mai/oxc-config';

export default defineOxlintConfig({
	features: {
		typeAware: false,
	},
	overrides: {
		overrides: [
			{
				// piの拡張機能はdefault export
				files: ['extensions/*.ts'],
				rules: { 'import/no-default-export': 'off' },
			},
		],
	},
});
