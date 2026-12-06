// Private chapter headlines and findings live in the data folder, never in this public repo.
import fs from 'node:fs';
import path from 'node:path';
const DATA = process.env.DATA_DIR || '/srv/lujurus/data';
const load = f => { try { return JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')); } catch { return {}; } };
export const FINDINGS = load('findings.json');
export const STORY = load('story.json');
