#!/usr/bin/env node
/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { runExtractEngineCli } from '../cli/extract-engine-cli.js';

runExtractEngineCli(process.argv.slice(2)).then((exitCode) => {
  process.exitCode = exitCode;
});
