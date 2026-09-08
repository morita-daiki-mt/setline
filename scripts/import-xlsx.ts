import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { parseArgs } from "node:util";
import { workbookMappingSchema } from "../src/import/import-model.ts";
import { parseXlsxBuffer } from "../src/import/xlsx-parser.ts";

const maxFileBytes = 20 * 1024 * 1024;

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exitCode = 2;
  throw new Error(message);
}

function issueCounts(codes: readonly { code: string }[]) {
  return Object.fromEntries(
    [...new Set(codes.map((issue) => issue.code))].map((code) => [
      code,
      codes.filter((issue) => issue.code === code).length,
    ]),
  );
}

try {
  const args = process.argv.slice(2);
  const { values } = parseArgs({
    args: args[0] === "--" ? args.slice(1) : args,
    options: {
      file: { type: "string" },
      mapping: { type: "string" },
      "dry-run": { type: "boolean" },
      apply: { type: "boolean" },
    },
    strict: true,
    allowPositionals: false,
  });
  const file = values.file;
  const mappingPath = values.mapping;
  if (!file || !mappingPath || !values["dry-run"] || values.apply) {
    fail(
      "--file、--mapping、--dry-runを指定してください。--applyは未実装です。",
    );
  }
  if (!file.toLowerCase().endsWith(".xlsx"))
    fail("入力は.xlsxに限定しています。");
  const size = statSync(file).size;
  if (size > maxFileBytes) fail("入力ファイルが20MiBを超えています。");
  const buffer = readFileSync(file);
  const sourceHash = createHash("sha256").update(buffer).digest("hex");
  const mapping = workbookMappingSchema.parse(
    JSON.parse(readFileSync(mappingPath, "utf8")),
  );
  const normalized = parseXlsxBuffer(buffer, sourceHash, mapping);
  process.stdout.write(
    `${JSON.stringify({
      sourceHash: normalized.sourceHash,
      schemaVersion: normalized.schemaVersion,
      counts: normalized.counts,
      sheetCounts: normalized.sheetCounts,
      weekCounts: normalized.weekCounts,
      warningCodes: issueCounts(normalized.warnings),
      errorCodes: issueCounts(normalized.errors),
    })}\n`,
  );
  if (normalized.errors.length > 0) process.exitCode = 2;
} catch (_error) {
  if (process.exitCode !== 2) {
    process.stderr.write("XLSXのdry-runに失敗しました。\n");
    process.exitCode = 2;
  }
}
