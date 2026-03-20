import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdirSync, writeFileSync, symlinkSync, rmSync } from 'fs';
import { basename, join } from 'path';
import { tmpdir } from 'os';
import {
  findAllSkills,
  findSkill,
  findAllRuntimeSkillsRecursive,
  findRuntimeSkillRecursive,
} from '../../src/utils/skills.js';
import * as dirsModule from '../../src/utils/dirs.js';

const testId = Math.random().toString(36).slice(2);
const testTempDir = join(tmpdir(), `openskills-test-${testId}`);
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
  body: string = 'This is a test skill.',
): void {
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(
    join(skillDir, 'SKILL.md'),
    `---
name: ${skillName}
description: ${description}
---

# ${skillName}

${body}`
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

function createBrokenSymlink(skillsDir: string, skillName: string): void {
  mkdirSync(skillsDir, { recursive: true });
  const nonExistentTarget = join(testTempDir, 'non-existent', skillName);
  symlinkSync(nonExistentTarget, join(skillsDir, skillName), 'dir');
}

describe('skills.ts', () => {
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

  describe('findAllSkills (shallow)', () => {
    it('should find regular top-level skills', () => {
      createSkill(testProjectClaudeSkillsDir, 'regular-skill', 'A regular skill');

      const skills = findAllSkills();

      expect(skills).toHaveLength(1);
      expect(skills[0].name).toBe('regular-skill');
      expect(skills[0].description).toBe('A regular skill');
      expect(skills[0].location).toBe('project');
    });

    it('should find top-level symlinked skill directories', () => {
      createSkill(
        testSymlinkTargetDir,
        'symlinked-skill',
        'A symlinked skill',
        'This is a symlinked test skill.',
      );
      symlinkSync(
        join(testSymlinkTargetDir, 'symlinked-skill'),
        join(testGlobalClaudeSkillsDir, 'symlinked-skill'),
        'dir',
      );

      const skills = findAllSkills();

      expect(skills).toHaveLength(1);
      expect(skills[0].name).toBe('symlinked-skill');
      expect(skills[0].description).toBe('A symlinked skill');
      expect(skills[0].location).toBe('global');
    });

    it('should keep nested bundle layouts invisible to shallow discovery', () => {
      createNestedSkill(
        testProjectAgentSkillsDir,
        ['codex-office-general', 'doc'],
        'Nested doc skill',
        'Nested doc body.',
      );

      const skills = findAllSkills();

      expect(skills).toHaveLength(0);
    });

    it('should skip broken symlinks gracefully', () => {
      createSkill(testProjectClaudeSkillsDir, 'good-skill', 'Good skill');
      createBrokenSymlink(testGlobalClaudeSkillsDir, 'broken-symlink');

      const skills = findAllSkills();

      expect(skills).toHaveLength(1);
      expect(skills[0].name).toBe('good-skill');
    });

    it('should deduplicate skills with the same name using current precedence', () => {
      createSkill(testProjectAgentSkillsDir, 'duplicate-skill', 'Project agent version');
      createSkill(testGlobalAgentSkillsDir, 'duplicate-skill', 'Global agent version');
      createSkill(testProjectClaudeSkillsDir, 'duplicate-skill', 'Project claude version');

      const skills = findAllSkills();

      expect(skills).toHaveLength(1);
      expect(skills[0].name).toBe('duplicate-skill');
      expect(skills[0].description).toBe('Project agent version');
      expect(skills[0].location).toBe('project');
    });
  });

  describe('findSkill (shallow)', () => {
    it('should find a top-level skill by name', () => {
      createSkill(testProjectClaudeSkillsDir, 'my-skill', 'My skill description');

      const skill = findSkill('my-skill');

      expect(skill).not.toBeNull();
      expect(skill?.path).toContain('my-skill/SKILL.md');
      expect(skill?.baseDir).toContain('my-skill');
      expect(skill?.source).toBe(testProjectClaudeSkillsDir);
    });

    it('should not resolve nested runtime-only leaves', () => {
      createNestedSkill(
        testProjectAgentSkillsDir,
        ['codex-office-general', 'doc'],
        'Nested doc skill',
      );

      const skill = findSkill('doc');

      expect(skill).toBeNull();
    });

    it('should return project skill over global with same name', () => {
      createSkill(testProjectClaudeSkillsDir, 'shared-skill', 'Project');
      createSkill(testGlobalClaudeSkillsDir, 'shared-skill', 'Global');

      const skill = findSkill('shared-skill');

      expect(skill).not.toBeNull();
      expect(skill?.source).toBe(testProjectClaudeSkillsDir);
    });
  });

  describe('findAllRuntimeSkillsRecursive', () => {
    it('should discover both top-level and nested leaf skills recursively', () => {
      createNestedSkill(
        testProjectAgentSkillsDir,
        ['codex-office-general', 'doc'],
        'Nested doc skill',
      );
      createSkill(testGlobalClaudeSkillsDir, 'legacy-top-level', 'Legacy top-level skill');

      const skills = findAllRuntimeSkillsRecursive();

      expect(skills).toHaveLength(2);
      expect(skills.map((skill) => skill.name)).toEqual(['doc', 'legacy-top-level']);
      expect(skills.find((skill) => skill.name === 'doc')?.location).toBe('project');
      expect(skills.find((skill) => skill.name === 'legacy-top-level')?.location).toBe('global');
    });

    it('should discover nested skills through symlinked bundle directories', () => {
      const linkedLeaf = createSymlinkedBundle(
        testProjectAgentSkillsDir,
        'codex-office-general',
        ['doc'],
        'Symlinked nested doc',
      );

      const skills = findAllRuntimeSkillsRecursive();

      expect(skills).toHaveLength(1);
      expect(skills[0].name).toBe('doc');
      expect(skills[0].description).toBe('Symlinked nested doc');
      expect(skills[0].path).toBe(linkedLeaf);
    });

    it('should stop descending once a skill leaf is found', () => {
      const leafDir = createNestedSkill(
        testProjectAgentSkillsDir,
        ['codex-office-general', 'doc'],
        'Nested doc skill',
      );
      createNestedSkill(
        leafDir,
        ['references', 'accidental-skill'],
        'Nested asset that should stay hidden',
      );

      const skills = findAllRuntimeSkillsRecursive();

      expect(skills).toHaveLength(1);
      expect(skills[0].name).toBe('doc');
    });

    it('should keep current root precedence for duplicate flat leaf names', () => {
      createNestedSkill(testGlobalAgentSkillsDir, ['bundle', 'doc'], 'Global agent version');
      createNestedSkill(testProjectClaudeSkillsDir, ['bundle', 'doc'], 'Project claude version');
      createNestedSkill(testGlobalClaudeSkillsDir, ['bundle', 'doc'], 'Global claude version');

      const skills = findAllRuntimeSkillsRecursive();

      expect(skills).toHaveLength(1);
      expect(skills[0].name).toBe('doc');
      expect(skills[0].description).toBe('Global agent version');
      expect(skills[0].location).toBe('global');
    });

    it('should prefer project .agent skills over every lower-precedence root', () => {
      createNestedSkill(testProjectAgentSkillsDir, ['bundle', 'pdf'], 'Project agent version');
      createNestedSkill(testGlobalAgentSkillsDir, ['bundle', 'pdf'], 'Global agent version');
      createNestedSkill(testProjectClaudeSkillsDir, ['bundle', 'pdf'], 'Project claude version');
      createNestedSkill(testGlobalClaudeSkillsDir, ['bundle', 'pdf'], 'Global claude version');

      const skills = findAllRuntimeSkillsRecursive();

      expect(skills).toHaveLength(1);
      expect(skills[0].name).toBe('pdf');
      expect(skills[0].description).toBe('Project agent version');
      expect(skills[0].location).toBe('project');
    });

    it('should skip broken symlink bundles gracefully', () => {
      createNestedSkill(testProjectAgentSkillsDir, ['bundle', 'slides'], 'Slides skill');
      createBrokenSymlink(testGlobalAgentSkillsDir, 'broken-bundle');

      const skills = findAllRuntimeSkillsRecursive();

      expect(skills).toHaveLength(1);
      expect(skills[0].name).toBe('slides');
    });
  });

  describe('findRuntimeSkillRecursive', () => {
    it('should find a nested leaf by its flat runtime name', () => {
      const skillDir = createNestedSkill(
        testProjectAgentSkillsDir,
        ['codex-office-general', 'spreadsheet'],
        'Spreadsheet skill',
      );

      const skill = findRuntimeSkillRecursive('spreadsheet');

      expect(skill).not.toBeNull();
      expect(skill?.path).toBe(join(skillDir, 'SKILL.md'));
      expect(skill?.baseDir).toBe(skillDir);
      expect(skill?.source).toBe(testProjectAgentSkillsDir);
    });

    it('should preserve root precedence when resolving duplicates', () => {
      const preferredDir = createNestedSkill(
        testGlobalAgentSkillsDir,
        ['bundle', 'doc'],
        'Global agent version',
      );
      createNestedSkill(
        testProjectClaudeSkillsDir,
        ['bundle', 'doc'],
        'Project claude version',
      );

      const skill = findRuntimeSkillRecursive('doc');

      expect(skill).not.toBeNull();
      expect(skill?.baseDir).toBe(preferredDir);
      expect(skill?.source).toBe(testGlobalAgentSkillsDir);
    });

    it('should still resolve one-level skills through the runtime helper', () => {
      const skillDir = createSkill(
        testGlobalClaudeSkillsDir,
        'legacy-top-level',
        'Legacy top-level skill',
      );

      const skill = findRuntimeSkillRecursive('legacy-top-level');

      expect(skill).not.toBeNull();
      expect(skill?.path).toBe(join(skillDir, 'SKILL.md'));
      expect(skill?.baseDir).toBe(skillDir);
      expect(basename(skill?.baseDir || '')).toBe('legacy-top-level');
    });
  });
});
