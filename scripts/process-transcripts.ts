import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BritishIpaDictionary } from './transcript-pipeline/ipa-dictionary.ts';
import { processTranscript } from './transcript-pipeline/clip-selector.ts';
import {
  DETERMINISTIC_FEATURES,
  type DeterministicFeature,
  type RawTranscriptFile,
} from './transcript-pipeline/types.ts';

export interface CliOptions {
  force: boolean;
  dryRun: boolean;
  file: string | null;
  inputDir: string;
  outputDir: string;
  enUkPath: string;
  customIpaPath: string;
  silent?: boolean;
}

export interface FileRunReport {
  filename: string;
  status: 'skipped' | 'generated' | 'overwritten' | 'would-generate' | 'would-overwrite';
  clipCount: number;
  candidateCount: number;
  usedFallbackMerging: boolean;
  featCounts: Partial<Record<DeterministicFeature, number>>;
}

export interface CliRunSummary {
  skippedFiles: string[];
  processedFiles: FileRunReport[];
  writtenFiles: string[];
  manifestUpdated: boolean;
  manifestEntries: string[];
  primaryFeatDistribution: Record<DeterministicFeature, number>;
  topUnknownWords: Array<{ word: string; count: number }>;
  elapsedMs: number;
}

export function resolveDefaultInputDir(repoRoot: string): string {
  const lower = path.join(repoRoot, 'resources', 'original');
  if (fs.existsSync(lower)) return lower;
  const capitalized = path.join(repoRoot, 'resources', 'Original');
  if (fs.existsSync(capitalized)) return capitalized;
  return lower;
}

export function parseCliArgs(argv: readonly string[], repoRoot: string): CliOptions {
  let force = false;
  let dryRun = false;
  let file: string | null = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--force') {
      force = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--file') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('Missing filename after --file');
      }
      file = next;
      i += 1;
    } else if (arg.startsWith('--file=')) {
      file = arg.slice('--file='.length);
      if (!file) throw new Error('Missing filename in --file=');
    } else if (arg === '--help' || arg === '-h') {
      printUsage();
      process.exit(0);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return {
    force,
    dryRun,
    file,
    inputDir: resolveDefaultInputDir(repoRoot),
    outputDir: path.join(repoRoot, 'resources', 'transcripts'),
    enUkPath: path.join(repoRoot, 'scripts', 'data', 'en_UK.txt'),
    customIpaPath: path.join(repoRoot, 'scripts', 'data', 'custom-ipa.json'),
  };
}

function printUsage(): void {
  console.log(
    [
      'Usage: node --experimental-strip-types scripts/process-transcripts.ts [options]',
      '',
      'Options:',
      '  --force            Reprocess and overwrite all existing output files',
      '  --file <filename>  Process only one specific file (implies overwrite for that file)',
      '  --dry-run          Run all rules and print summary without writing files',
      '  -h, --help         Show this help message',
    ].join('\n'),
  );
}

function normalizeTargetFilename(rawFile: string): string {
  const base = path.basename(rawFile.trim());
  return base.toLowerCase().endsWith('.json') ? base : `${base}.json`;
}

export function updateTranscriptManifest(outputDir: string): string[] {
  const entries = fs
    .readdirSync(outputDir)
    .filter((name) => name.toLowerCase().endsWith('.json') && name.toLowerCase() !== 'index.json')
    .sort((a, b) => a.localeCompare(b));

  const manifestPath = path.join(outputDir, 'index.json');
  fs.writeFileSync(manifestPath, `${JSON.stringify(entries, null, 2)}\n`, 'utf8');
  return entries;
}

export function runTranscriptProcessor(options: CliOptions): CliRunSummary {
  const startedAt = Date.now();
  const {
    force,
    dryRun,
    file,
    inputDir,
    outputDir,
    enUkPath,
    customIpaPath,
    silent = false,
  } = options;

  if (!fs.existsSync(inputDir)) {
    throw new Error(`Input directory not found: ${inputDir}`);
  }

  const dict = new BritishIpaDictionary({
    enUkPath,
    customIpaPath,
    ensureCustomFile: !dryRun,
  });

  let inputFiles: string[];
  if (file) {
    const targetName = normalizeTargetFilename(file);
    const fullTarget = path.join(inputDir, targetName);
    if (!fs.existsSync(fullTarget)) {
      throw new Error(`Requested input file not found: ${fullTarget}`);
    }
    inputFiles = [targetName];
  } else {
    inputFiles = fs
      .readdirSync(inputDir)
      .filter((name) => name.toLowerCase().endsWith('.json'))
      .sort((a, b) => a.localeCompare(b));
  }

  const skippedFiles: string[] = [];
  const processedFiles: FileRunReport[] = [];
  const writtenFiles: string[] = [];
  const globalUnknownCounts = new Map<string, number>();

  const primaryFeatDistribution = {} as Record<DeterministicFeature, number>;
  for (const feat of DETERMINISTIC_FEATURES) {
    primaryFeatDistribution[feat] = 0;
  }

  const shouldOverwrite = force || file !== null;

  for (const filename of inputFiles) {
    const inPath = path.join(inputDir, filename);
    const outPath = path.join(outputDir, filename);
    const alreadyExists = fs.existsSync(outPath);

    if (alreadyExists && !shouldOverwrite) {
      skippedFiles.push(filename);
      continue;
    }

    const raw = JSON.parse(fs.readFileSync(inPath, 'utf8')) as RawTranscriptFile;
    const result = processTranscript(raw, dict);

    const featCounts: Partial<Record<DeterministicFeature, number>> = {};
    for (const clip of result.output.clips) {
      featCounts[clip.primaryFeat] = (featCounts[clip.primaryFeat] ?? 0) + 1;
      primaryFeatDistribution[clip.primaryFeat] += 1;
    }

    for (const [word, count] of result.unknownWordCounts.entries()) {
      globalUnknownCounts.set(word, (globalUnknownCounts.get(word) ?? 0) + count);
    }

    let status: FileRunReport['status'];
    if (dryRun) {
      status = alreadyExists ? 'would-overwrite' : 'would-generate';
    } else {
      fs.mkdirSync(outputDir, { recursive: true });
      fs.writeFileSync(outPath, `${JSON.stringify(result.output, null, 2)}\n`, 'utf8');
      writtenFiles.push(filename);
      status = alreadyExists ? 'overwritten' : 'generated';
    }

    processedFiles.push({
      filename,
      status,
      clipCount: result.output.clips.length,
      candidateCount: result.candidateCount,
      usedFallbackMerging: result.usedFallbackMerging,
      featCounts,
    });
  }

  let manifestUpdated = false;
  let manifestEntries: string[] = [];
  if (!dryRun && writtenFiles.length > 0) {
    manifestEntries = updateTranscriptManifest(outputDir);
    manifestUpdated = true;
  }

  const topUnknownWords = [...globalUnknownCounts.entries()]
    .filter(([, count]) => count >= 3)
    .sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : a[0].localeCompare(b[0])))
    .map(([word, count]) => ({ word, count }));

  const summary: CliRunSummary = {
    skippedFiles,
    processedFiles,
    writtenFiles,
    manifestUpdated,
    manifestEntries,
    primaryFeatDistribution,
    topUnknownWords,
    elapsedMs: Date.now() - startedAt,
  };

  if (!silent) {
    printRunSummary(summary, options, dict);
  }

  return summary;
}

function printRunSummary(
  summary: CliRunSummary,
  options: CliOptions,
  dict: BritishIpaDictionary,
): void {
  const modeLabel = options.dryRun
    ? 'DRY RUN (no files written)'
    : options.file
      ? `SINGLE FILE (${options.file})`
      : options.force
        ? 'FORCE OVERWRITE'
        : 'DEFAULT (skip existing)';

  console.log(`\n=== Offline British IPA Transcript Processor [${modeLabel}] ===`);
  console.log(
    `Dictionary loaded: ${dict.enUkSize.toLocaleString()} en_UK entries, ${dict.customSize} custom overrides (${summary.elapsedMs}ms)`,
  );

  console.log(`\nSkipped files (${summary.skippedFiles.length}):`);
  if (summary.skippedFiles.length === 0) {
    console.log('  (none)');
  } else {
    for (const f of summary.skippedFiles) {
      console.log(`  - ${f}`);
    }
  }

  const generatedLabel = options.dryRun ? 'Processed files (dry-run)' : 'Generated / updated files';
  console.log(`\n${generatedLabel} (${summary.processedFiles.length}):`);
  if (summary.processedFiles.length === 0) {
    console.log('  (none)');
  } else {
    for (const report of summary.processedFiles) {
      const fb = report.usedFallbackMerging ? ' [fallback-merge]' : '';
      console.log(
        `  - ${report.filename.padEnd(22)} [${report.status}]  clips: ${String(report.clipCount).padStart(2)}  (candidates: ${report.candidateCount})${fb}`,
      );
    }
  }

  if (summary.processedFiles.length > 0) {
    console.log('\nprimaryFeat distribution (across processed files):');
    for (const feat of DETERMINISTIC_FEATURES) {
      const count = summary.primaryFeatDistribution[feat];
      const bar = '#'.repeat(count);
      console.log(`  ${feat.padEnd(14)} ${String(count).padStart(3)}  ${bar}`);
    }

    console.log('\nTop unknown words (count >= 3, add to scripts/data/custom-ipa.json if needed):');
    if (summary.topUnknownWords.length === 0) {
      console.log('  (none)');
    } else {
      for (const item of summary.topUnknownWords.slice(0, 40)) {
        console.log(`  ${item.word.padEnd(22)} ${item.count}`);
      }
      if (summary.topUnknownWords.length > 40) {
        console.log(`  ... and ${summary.topUnknownWords.length - 40} more`);
      }
    }
  }

  if (summary.manifestUpdated) {
    console.log(
      `\nManifest updated: ${path.join(options.outputDir, 'index.json')} (${summary.manifestEntries.length} files)`,
    );
  }
  console.log('');
}

// Run when invoked directly via Node CLI
const isDirectExecution =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  try {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const options = parseCliArgs(process.argv.slice(2), repoRoot);
    runTranscriptProcessor(options);
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
