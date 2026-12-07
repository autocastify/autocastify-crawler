import globals from 'globals';
import baseConfig from './eslint.config.base.js';

export default [
  ...baseConfig,
  {
    languageOptions: {
      globals: globals.node,
    },
  },
];
