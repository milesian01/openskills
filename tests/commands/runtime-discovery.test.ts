import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { listSkills } from '../../src/commands/list.js';
import { readSkill } from '../../src/commands/read.js';
import { syncAgentsMd } from '../../src/commands/sync.js';
import * as dirsModule from '../../src/utils/dirs.js';

const testId = Math.random().toString(36).slice(2);
const testTempDir = join(tmpdir(), `openskills-runtime-commands-${testId}`);
const testProjectRoot = join(testTempDir, 'project');
const testGlobalRoot = join(testTempDir, 'global');
const testProjectAgentSkillsDir = join(testProjectRoot, '.agent', 'skills');
const testGlobalAgentSkillsDir = join(testGlobalRoot, '.agent', 'skills');
const testProjectClaudeSkillsDir = join(testProjectRoot, '.claude', 'skills');
const testGlobalClaudeSkillsDir = join(testGlobalRoot, '.claude', 'skills');
const testSymlinkTargetDir = join(testTempDir, 'symlink-targets');

function writeSkill(
  skillDir: string,
  skillName: string,
  description: string = 'Test skill',
  body: string = 'Instructions for this test skill.',
): void {
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(
    join(skillDir, 'SKILL.md'),
    `---
name: ${skillName}
description: ${description}
---

# ${skillName}

${body}
`
  );
}

function createSkill(
  baseDir: string,
  skillName: string,
  description: string = 'Test skill',
  body?: string,
): string {
  const skillDir = join(baseDir, skillName);
  writeSkill(skillDir, skillName, description, body);
  return skillDir;
}

function createNestedSkill(
  baseDir: string,
  segments: string[],
  description: string = 'Test skill',
  body?: string,
): string {
  const skillName = segments[segments.length - 1];
  const skillDir = join(baseDir, ...segments);
  writeSkill(skillDir, skillName, description, body);
  return skillDir;
}

function createSymlinkedBundle(
  skillsDir: string,
  linkName: string,
  skillSegments: string[],
  description: string = 'Symlinked test skill',
  body?: string,
): string {
  const bundleDir = join(testSymlinkTargetDir, linkName);
  createNestedSkill(bundleDir, skillSegments, description, body);

  mkdirSync(skillsDir, { recursive: true });
  symlinkSync(bundleDir, join(skillsDir, linkName), 'dir');

  return join(skillsDir, linkName, ...skillSegments);
}

async function captureConsole(
  run: () => void | Promise<void>,
): Promise<{ stdout: string; stderr: string }> {
  const logs: string[] = [];
  const errors: string[] = [];
  const logSpy = vi.spyOn(console, 'log').mockImplementation((...args) => {
    logs.push(args.join(' '));
  });
  const errorSpy = vi.spyOn(console, 'error').mockImplementation((...args) => {
    errors.push(args.join(' '));
  });

  try {
    await run();
    return {
      stdout: logs.join('\n'),
      stderr: errors.join('\n'),
    };
  } finally {
    logSpy.mockRestore();
    errorSpy.mockRestore();
  }
}

describe('runtime discovery commands', () => {
  beforeEach(() => {
    mkdirSync(testProjectAgentSkillsDir, { recursive: true });
    mkdirSync(testGlobalAgentSkillsDir, { recursive: true });
    mkdirSync(testProjectClaudeSkillsDir, { recursive: true });
    mkdirSync(testGlobalClaudeSkillsDir, { recursive: true });
    mkdirSync(testSymlinkTargetDir, { recursive: true });

    vi.spyOn(dirsModule, 'getSearchDirs').mockReturnValue([
      testProjectAgentSkillsDir,
      testGlobalAgentSkillsDir,
      testProjectClaudeSkillsDir,
      testGlobalClaudeSkillsDir,
    ]);
    vi.spyOn(process, 'cwd').mockReturnValue(testProjectRoot);
  });

  afterEach(() => {
    rmSync(testTempDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('listSkills should include nested leaves discovered recursively', async () => {
    createSymlinkedBundle(
      testProjectAgentSkillsDir,
      'codex-office-general',
      ['doc'],
      'Symlinked nested doc',
    );
    createSkill(testGlobalClaudeSkillsDir, 'legacy-top-level', 'Legacy top-level skill');

    const { stdout } = await captureConsole(() => listSkills());

    expect(stdout).toContain('doc');
    expect(stdout).toContain('legacy-top-level');
    expect(stdout).toContain('Summary: 1 project, 1 global (2 total)');
  });

  it('readSkill should resolve nested leaves using existing precedence', async () => {
    const preferredDir = createNestedSkill(
      testProjectAgentSkillsDir,
      ['codex-office-general', 'doc'],
      'Project doc',
      'Project doc instructions.',
    );
    createNestedSkill(
      testGlobalClaudeSkillsDir,
      ['legacy-bundle', 'doc'],
      'Global doc',
      'Global doc instructions.',
    );

    const { stdout } = await captureConsole(() => readSkill('doc'));

    expect(stdout).toContain('Reading: doc');
    expect(stdout).toContain(`Base directory: ${preferredDir}`);
    expect(stdout).toContain('Project doc instructions.');
    expect(stdout).not.toContain('Global doc instructions.');
  });

  it('syncAgentsMd should write recursively discovered runtime skills to AGENTS.md', async () => {
    createNestedSkill(
      testProjectAgentSkillsDir,
      ['codex-office-general', 'pdf'],
      'PDF tools',
      'PDF instructions.',
    );
    createSkill(
      testGlobalAgentSkillsDir,
      'legacy-top-level',
      'Legacy top-level skill',
      'Legacy instructions.',
    );

    const outputPath = join(testTempDir, 'AGENTS.md');
    const { stdout } = await captureConsole(() => syncAgentsMd({ yes: true, output: outputPath }));
    const content = readFileSync(outputPath, 'utf-8');

    expect(stdout).toContain('2 skill(s)');
    expect(content).toContain('<name>pdf</name>');
    expect(content).toContain('<description>PDF tools</description>');
    expect(content).toContain('<location>project</location>');
    expect(content).toContain('<name>legacy-top-level</name>');
    expect(content).toContain('<description>Legacy top-level skill</description>');
    expect(content).toContain('<location>global</location>');
  });
});
