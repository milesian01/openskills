import { readFileSync, readdirSync, existsSync, statSync, realpathSync, Dirent } from 'fs';
import { basename, join } from 'path';
import { getSearchDirs } from './dirs.js';
import { extractYamlField } from './yaml.js';
import type { Skill, SkillLocation } from '../types.js';

/**
 * Check if a directory entry is a directory or a symlink pointing to a directory
 */
function isDirectoryOrSymlinkToDirectory(entry: Dirent, parentDir: string): boolean {
  if (entry.isDirectory()) {
    return true;
  }
  if (entry.isSymbolicLink()) {
    try {
      const fullPath = join(parentDir, entry.name);
      const stats = statSync(fullPath); // statSync follows symlinks
      return stats.isDirectory();
    } catch {
      // Broken symlink or permission error
      return false;
    }
  }
  return false;
}

function getDirectoryEntries(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

function resolveRealPath(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

function isProjectLocal(sourceDir: string): boolean {
  return sourceDir.includes(process.cwd());
}

function readSkillDefinition(skillName: string, skillDir: string, sourceDir: string): Skill {
  const content = readFileSync(join(skillDir, 'SKILL.md'), 'utf-8');

  return {
    name: skillName,
    description: extractYamlField(content, 'description'),
    location: isProjectLocal(sourceDir) ? 'project' : 'global',
    path: skillDir,
  };
}

function visitSkillDirectories(
  dir: string,
  ancestry: Set<string>,
  discovered: string[],
): void {
  const resolvedDir = resolveRealPath(dir);
  if (resolvedDir && ancestry.has(resolvedDir)) {
    return;
  }

  const nextAncestry = new Set(ancestry);
  if (resolvedDir) {
    nextAncestry.add(resolvedDir);
  }

  if (existsSync(join(dir, 'SKILL.md'))) {
    discovered.push(dir);
    return;
  }

  for (const entry of getDirectoryEntries(dir)) {
    if (!isDirectoryOrSymlinkToDirectory(entry, dir)) {
      continue;
    }

    visitSkillDirectories(join(dir, entry.name), nextAncestry, discovered);
  }
}

function findSkillDirectoriesRecursive(rootDir: string): string[] {
  const discovered: string[] = [];
  const rootRealPath = resolveRealPath(rootDir);
  const ancestry = new Set<string>();

  if (rootRealPath) {
    ancestry.add(rootRealPath);
  }

  for (const entry of getDirectoryEntries(rootDir)) {
    if (!isDirectoryOrSymlinkToDirectory(entry, rootDir)) {
      continue;
    }

    visitSkillDirectories(join(rootDir, entry.name), ancestry, discovered);
  }

  return discovered;
}

/**
 * Find all installed skills across directories
 */
export function findAllSkills(): Skill[] {
  const skills: Skill[] = [];
  const seen = new Set<string>();
  const dirs = getSearchDirs();

  for (const dir of dirs) {
    if (!existsSync(dir)) continue;

    const entries = readdirSync(dir, { withFileTypes: true });

    for (const entry of entries) {
      if (isDirectoryOrSymlinkToDirectory(entry, dir)) {
        // Deduplicate: only add if we haven't seen this skill name yet
        if (seen.has(entry.name)) continue;

        const skillPath = join(dir, entry.name, 'SKILL.md');
        if (existsSync(skillPath)) {
          skills.push(readSkillDefinition(entry.name, join(dir, entry.name), dir));
          seen.add(entry.name);
        }
      }
    }
  }

  return skills;
}

/**
 * Find specific skill by name
 */
export function findSkill(skillName: string): SkillLocation | null {
  const dirs = getSearchDirs();

  for (const dir of dirs) {
    const skillPath = join(dir, skillName, 'SKILL.md');
    if (existsSync(skillPath)) {
      return {
        path: skillPath,
        baseDir: join(dir, skillName),
        source: dir,
      };
    }
  }

  return null;
}

/**
 * Recursively find runtime-visible skills within the existing search roots.
 * Stops descending after the first directory that contains SKILL.md.
 */
export function findAllRuntimeSkillsRecursive(): Skill[] {
  const skills: Skill[] = [];
  const seen = new Set<string>();

  for (const dir of getSearchDirs()) {
    if (!existsSync(dir)) {
      continue;
    }

    for (const skillDir of findSkillDirectoriesRecursive(dir)) {
      const skillName = basename(skillDir);
      if (seen.has(skillName)) {
        continue;
      }

      skills.push(readSkillDefinition(skillName, skillDir, dir));
      seen.add(skillName);
    }
  }

  return skills;
}

/**
 * Recursively find a runtime-visible skill by its flat leaf directory name.
 */
export function findRuntimeSkillRecursive(skillName: string): SkillLocation | null {
  for (const dir of getSearchDirs()) {
    if (!existsSync(dir)) {
      continue;
    }

    for (const skillDir of findSkillDirectoriesRecursive(dir)) {
      if (basename(skillDir) !== skillName) {
        continue;
      }

      return {
        path: join(skillDir, 'SKILL.md'),
        baseDir: skillDir,
        source: dir,
      };
    }
  }

  return null;
}
