import { execFile } from "node:child_process";
import { accessSync, constants as fsConstants } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { LookImage, OutlineOcrBox } from "../../outline.ts";

const OCR_TIMEOUT_MS = 8_000;
const MIN_CONFIDENCE = 40;

function ocrBinary(): string {
	return process.env.PI_COMPUTER_USE_TESSERACT?.trim() || "tesseract";
}

function executable(file: string): boolean {
	try {
		accessSync(file, fsConstants.X_OK);
		return true;
	} catch {
		return false;
	}
}

export function ocrAvailable(): boolean {
	const binary = ocrBinary();
	if (binary.includes("/") || binary.includes("\\")) return executable(binary);
	for (const directory of (process.env.PATH ?? "").split(path.delimiter)) {
		if (directory && executable(path.join(directory, binary))) return true;
	}
	return false;
}

let cachedLanguages: Promise<string> | undefined;

function run(binary: string, args: string[], options: { timeout: number; signal?: AbortSignal }): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile(binary, args, { timeout: options.timeout, maxBuffer: 4 * 1024 * 1024, signal: options.signal }, (error, stdout) => {
			if (error) reject(error);
			else resolve(String(stdout ?? ""));
		});
	});
}

async function languages(): Promise<string> {
	if (cachedLanguages) return cachedLanguages;
	cachedLanguages = (async () => {
		const override = process.env.PI_COMPUTER_USE_OCR_LANG?.trim();
		if (override) return override;
		try {
			const stdout = await run(ocrBinary(), ["--list-langs"], { timeout: 4_000 });
			const available = new Set(stdout.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith("List of available")));
			const selected: string[] = [];
			if (available.has("chi_sim")) selected.push("chi_sim");
			if (available.has("eng")) selected.push("eng");
			if (selected.length) return selected.join("+");
		} catch {
			// Fall back to the default tesseract language.
		}
		return "eng";
	})();
	return cachedLanguages;
}

export function parseTesseractTsv(stdout: string): OutlineOcrBox[] {
	const groups = new Map<string, { words: string[]; left: number; top: number; right: number; bottom: number; confSum: number; confWeight: number }>();
	for (const line of stdout.split(/\r?\n/)) {
		const parts = line.split("\t");
		if (parts.length < 12 || parts[0] !== "5") continue;
		const text = (parts[11] ?? "").trim();
		if (!text) continue;
		const confidence = Number(parts[10]);
		if (!Number.isFinite(confidence) || confidence < MIN_CONFIDENCE) continue;
		const left = Number(parts[6]), top = Number(parts[7]), width = Number(parts[8]), height = Number(parts[9]);
		if (![left, top, width, height].every(Number.isFinite)) continue;
		const key = `${parts[2]}:${parts[3]}:${parts[4]}`;
		const group = groups.get(key) ?? {
			words: [], left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity, confSum: 0, confWeight: 0,
		};
		group.words.push(text);
		group.left = Math.min(group.left, left);
		group.top = Math.min(group.top, top);
		group.right = Math.max(group.right, left + width);
		group.bottom = Math.max(group.bottom, top + height);
		group.confSum += Math.min(100, Math.max(0, confidence)) * text.length;
		group.confWeight += text.length;
		groups.set(key, group);
	}
	return [...groups.values()]
		.map(group => ({
			text: group.words.join(" ").replace(/(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g, ""),
			confidence: group.confWeight ? group.confSum / group.confWeight / 100 : 0,
			rect: { x: group.left, y: group.top, w: Math.max(0, group.right - group.left), h: Math.max(0, group.bottom - group.top) },
		}))
		.filter(box => box.text && box.rect.w > 0 && box.rect.h > 0);
}

export async function recognizeImageText(image: LookImage, signal?: AbortSignal): Promise<OutlineOcrBox[]> {
	if (!image.jpegBase64) return [];
	const directory = await mkdtemp(path.join(os.tmpdir(), "pi-cu-ocr-"));
	const extension = image.mimeType === "image/png" ? "png" : "jpg";
	const file = path.join(directory, `capture.${extension}`);
	try {
		await writeFile(file, Buffer.from(image.jpegBase64, "base64"), { mode: 0o600 });
		const language = await languages();
		const stdout = await run(ocrBinary(), [file, "stdout", "-l", language, "--psm", "11", "tsv"], {
			timeout: OCR_TIMEOUT_MS, signal,
		});
		return parseTesseractTsv(stdout);
	} finally {
		await rm(directory, { recursive: true, force: true }).catch(() => undefined);
	}
}
