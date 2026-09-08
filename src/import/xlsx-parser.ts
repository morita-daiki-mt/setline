import type { CellObject, WorkBook, WorkSheet } from "xlsx";
import XLSX from "xlsx";
import {
  type ImportIssue,
  type NormalizedExercise,
  type NormalizedImport,
  type NormalizedSession,
  type NormalizedSet,
  type NormalizedTechnique,
  type Provenance,
  type SourceLocation,
  type WorkbookMapping,
  workbookMappingSchema,
} from "./import-model.ts";

type CellRead = {
  cell: CellObject | undefined;
  value: CellObject["v"] | null;
  present: boolean;
};

type NumberRead = CellRead & {
  number: number | null;
  valid: boolean;
};

type IssueLists = {
  warnings: ImportIssue[];
  errors: ImportIssue[];
};

type DayBlock = {
  startRow: number;
  endRow: number;
  week: number;
  day: number;
  dayName: string;
};

const allowedRpe = new Set([6, 7, 8, 9, 9.5, 10]);

function location(sheet: string, range: string): SourceLocation {
  return { sheet, range };
}

function addIssue(
  issues: IssueLists,
  kind: keyof IssueLists,
  code: ImportIssue["code"],
  source: SourceLocation,
) {
  issues[kind].push({ code, location: source });
}

function rawValue(cell: CellObject | undefined): CellObject["v"] | null {
  return cell?.v === undefined || cell.v === null ? null : cell.v;
}

function isBlankValue(
  value: CellObject["v"] | null,
  blankMarkers: readonly string[],
) {
  return (
    value === null ||
    (typeof value === "string" && blankMarkers.includes(value.trim()))
  );
}

function cellAt(
  sheet: WorkSheet,
  address: string,
  sheetName: string,
  mapping: WorkbookMapping,
  issues: IssueLists,
): CellRead {
  const cell = sheet[address] as CellObject | undefined;
  const value = rawValue(cell);
  if (cell?.f && value === null) {
    addIssue(
      issues,
      "warnings",
      "formula_result_missing",
      location(sheetName, address),
    );
  }
  return {
    cell,
    value,
    present: !isBlankValue(value, mapping.blankMarkers),
  };
}

function textOf(read: CellRead, _mapping: WorkbookMapping) {
  if (!read.present || read.value === null) return null;
  if (read.value instanceof Date) return read.value.toISOString();
  return String(read.value).trim();
}

function numberOf(read: CellRead, _mapping: WorkbookMapping): NumberRead {
  if (!read.present || read.value === null) {
    return { ...read, number: null, valid: true };
  }
  const number =
    typeof read.value === "number"
      ? read.value
      : Number(String(read.value).replaceAll(",", ""));
  return {
    ...read,
    number: Number.isFinite(number) ? number : null,
    valid: Number.isFinite(number),
  };
}

function integerOf(read: CellRead, mapping: WorkbookMapping) {
  const number = numberOf(read, mapping);
  return {
    ...number,
    valid:
      number.valid &&
      (number.number === null || Number.isInteger(number.number)),
  };
}

function excelDate(
  read: CellRead,
  date1904: boolean,
  mapping: WorkbookMapping,
): string | null {
  if (!read.present || read.value === null) return null;
  if (read.value instanceof Date) return read.value.toISOString().slice(0, 10);
  const value = numberOf(read, mapping).number;
  if (value === null) return null;
  const parsed = XLSX.SSF.parse_date_code(value, { date1904 });
  if (!parsed || !parsed.y || !parsed.m || !parsed.d) return null;
  const date = new Date(Date.UTC(parsed.y, parsed.m - 1, parsed.d));
  if (
    date.getUTCFullYear() !== parsed.y ||
    date.getUTCMonth() !== parsed.m - 1 ||
    date.getUTCDate() !== parsed.d
  ) {
    return null;
  }
  return `${String(parsed.y).padStart(4, "0")}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
}

function cellAddress(column: string, row: number) {
  return `${column}${row}`;
}

function sheetLastRow(sheet: WorkSheet) {
  const range = XLSX.utils.decode_range(sheet["!ref"] ?? "A1");
  return range.e.r + 1;
}

function readTextAt(
  sheet: WorkSheet,
  sheetName: string,
  column: string,
  row: number,
  mapping: WorkbookMapping,
  issues: IssueLists,
) {
  return textOf(
    cellAt(sheet, cellAddress(column, row), sheetName, mapping, issues),
    mapping,
  );
}

function findDayBlocks(
  sheet: WorkSheet,
  sheetName: string,
  week: number,
  mapping: WorkbookMapping,
  issues: IssueLists,
): DayBlock[] {
  const pattern = new RegExp(mapping.dayTitlePattern);
  const lastRow = sheetLastRow(sheet);
  const blocks: DayBlock[] = [];
  for (let row = 1; row <= lastRow; row += 1) {
    const title = readTextAt(sheet, sheetName, "A", row, mapping, issues);
    if (!title) continue;
    const match = pattern.exec(title);
    if (!match) continue;
    const day = Number(match.groups?.day ?? match[2]);
    const titleWeek = Number(match.groups?.week ?? match[1]);
    const dayName = (match.groups?.dayName ?? match[3] ?? "").trim();
    const source = location(sheetName, `A${row}`);
    if (!Number.isInteger(day) || !dayName) {
      addIssue(issues, "errors", "unmapped_day", source);
      continue;
    }
    if (titleWeek !== week) addIssue(issues, "errors", "unmapped_week", source);
    blocks.push({ startRow: row, endRow: lastRow + 1, week, day, dayName });
  }
  for (let index = 0; index < blocks.length - 1; index += 1) {
    const current = blocks[index];
    const next = blocks[index + 1];
    if (current && next) current.endRow = next.startRow;
  }
  return blocks;
}

function exerciseLookup(
  workbook: WorkBook,
  mapping: WorkbookMapping,
  issues: IssueLists,
) {
  const sheet = workbook.Sheets[mapping.exerciseList.sheet];
  const lookup = new Map<string, string[]>();
  if (!sheet) {
    addIssue(
      issues,
      "errors",
      "unknown_exercise",
      location(mapping.exerciseList.sheet, "A1"),
    );
    return lookup;
  }
  const lastRow = sheetLastRow(sheet);
  for (let row = mapping.exerciseList.headerRow + 1; row <= lastRow; row += 1) {
    const slotKey = readTextAt(
      sheet,
      mapping.exerciseList.sheet,
      mapping.exerciseList.columns.slotKey,
      row,
      mapping,
      issues,
    );
    const dayName = readTextAt(
      sheet,
      mapping.exerciseList.sheet,
      mapping.exerciseList.columns.dayName,
      row,
      mapping,
      issues,
    );
    if (!slotKey || !dayName) continue;
    for (const column of mapping.exerciseList.columns.exerciseNames) {
      const exerciseName = readTextAt(
        sheet,
        mapping.exerciseList.sheet,
        column,
        row,
        mapping,
        issues,
      );
      if (!exerciseName) continue;
      const key = `${dayName}\u0000${exerciseName}`;
      const values = lookup.get(key) ?? [];
      if (!values.includes(slotKey)) values.push(slotKey);
      lookup.set(key, values);
    }
  }
  return lookup;
}

function sourceProvenance(
  sheetName: string,
  range: string,
  formulaResult: boolean,
  sourceUnit: string | null,
  datePrecision: "day" | null = null,
  legacyAssumedEqual = false,
): Provenance {
  return {
    source: location(sheetName, range),
    formulaResult,
    sourceUnit,
    datePrecision,
    legacyAssumedEqual,
  };
}

function parseSet(
  sheet: WorkSheet,
  sheetName: string,
  row: number,
  setIndex: number,
  exerciseName: string,
  mapping: WorkbookMapping,
  issues: IssueLists,
): NormalizedSet {
  const columns = mapping.columns.sets[setIndex];
  if (!columns) {
    addIssue(
      issues,
      "errors",
      "invalid_set_count",
      location(sheetName, `A${row}:M${row}`),
    );
    return {
      sourceKey: `${sheetName}:row-${row}:set-${setIndex + 1}`,
      source: location(sheetName, `A${row}:M${row}`),
      orderIndex: setIndex,
      kind: "work",
      status: "missing",
      weightGrams: null,
      rep: null,
      leftRep: null,
      rightRep: null,
      rpe: null,
      provenance: sourceProvenance(sheetName, `A${row}:M${row}`, false, null),
    };
  }
  const weight = numberOf(
    cellAt(
      sheet,
      cellAddress(columns.weightKg, row),
      sheetName,
      mapping,
      issues,
    ),
    mapping,
  );
  const rep = integerOf(
    cellAt(sheet, cellAddress(columns.rep, row), sheetName, mapping, issues),
    mapping,
  );
  const rpe = numberOf(
    cellAt(sheet, cellAddress(columns.rpe, row), sheetName, mapping, issues),
    mapping,
  );
  const sourceRange = `${columns.weightKg}${row}:${columns.rpe}${row}`;
  const invalid =
    !weight.valid ||
    !rep.valid ||
    !rpe.valid ||
    (weight.number !== null && (weight.number < 0 || weight.number > 1000)) ||
    (rep.number !== null && (rep.number < 0 || rep.number > 100)) ||
    (rpe.number !== null && !allowedRpe.has(rpe.number));
  if (invalid) {
    addIssue(
      issues,
      "warnings",
      "invalid_set_value",
      location(sheetName, sourceRange),
    );
  }
  const hasValue = weight.present || rep.present || rpe.present;
  const completed = !invalid && hasValue && rep.number !== null;
  const unilateral = mapping.unilateralExercises.includes(exerciseName);
  const weightGrams =
    completed && weight.number !== null
      ? Math.round(weight.number * 1000)
      : null;
  return {
    sourceKey: `${sheetName}:row-${row}:set-${setIndex + 1}`,
    source: location(sheetName, sourceRange),
    orderIndex: setIndex,
    kind: "work",
    status: completed ? "completed" : "missing",
    weightGrams,
    rep: completed && !unilateral ? rep.number : null,
    leftRep: completed && unilateral ? rep.number : null,
    rightRep: completed && unilateral ? rep.number : null,
    rpe: completed ? rpe.number : null,
    provenance: sourceProvenance(
      sheetName,
      sourceRange,
      Boolean(weight.cell?.f || rep.cell?.f || rpe.cell?.f),
      "kg",
      null,
      unilateral && completed,
    ),
  };
}

function parseDate(
  sheet: WorkSheet,
  sheetName: string,
  row: number,
  mapping: WorkbookMapping,
  date1904: boolean,
  issues: IssueLists,
) {
  const address = cellAddress(mapping.columns.date, row);
  const read = cellAt(sheet, address, sheetName, mapping, issues);
  if (!read.present) {
    addIssue(issues, "errors", "missing_date", location(sheetName, address));
    return { date: null, formulaResult: Boolean(read.cell?.f) };
  }
  const date = excelDate(read, date1904, mapping);
  if (!date) {
    addIssue(issues, "errors", "invalid_date", location(sheetName, address));
  }
  return { date, formulaResult: Boolean(read.cell?.f && read.value !== null) };
}

function parseReadiness(
  sheet: WorkSheet,
  sheetName: string,
  row: number,
  mapping: WorkbookMapping,
  issues: IssueLists,
) {
  const bodyWeight = numberOf(
    cellAt(
      sheet,
      cellAddress(mapping.columns.bodyWeightKg, row),
      sheetName,
      mapping,
      issues,
    ),
    mapping,
  );
  const sleep = numberOf(
    cellAt(
      sheet,
      cellAddress(mapping.columns.sleepHours, row),
      sheetName,
      mapping,
      issues,
    ),
    mapping,
  );
  const fatigue = numberOf(
    cellAt(
      sheet,
      cellAddress(mapping.columns.fatigueOutOfTen, row),
      sheetName,
      mapping,
      issues,
    ),
    mapping,
  );
  if (
    bodyWeight.present &&
    (!bodyWeight.valid ||
      bodyWeight.number === null ||
      bodyWeight.number < 0 ||
      bodyWeight.number > 1000)
  ) {
    addIssue(
      issues,
      "warnings",
      "invalid_body_weight",
      location(sheetName, cellAddress(mapping.columns.bodyWeightKg, row)),
    );
  }
  if (sleep.present) {
    addIssue(
      issues,
      sleep.valid ? "warnings" : "warnings",
      sleep.valid ? "sleep_scale_mismatch" : "invalid_readiness_value",
      location(sheetName, cellAddress(mapping.columns.sleepHours, row)),
    );
  }
  if (fatigue.present) {
    addIssue(
      issues,
      "warnings",
      fatigue.valid ? "fatigue_scale_mismatch" : "invalid_readiness_value",
      location(sheetName, cellAddress(mapping.columns.fatigueOutOfTen, row)),
    );
  }
  return {
    bodyWeightGrams:
      bodyWeight.valid &&
      bodyWeight.number !== null &&
      bodyWeight.number >= 0 &&
      bodyWeight.number <= 1000
        ? Math.round(bodyWeight.number * 1000)
        : null,
    sleepHours: sleep.valid ? sleep.number : null,
    fatigueOutOfTen: fatigue.valid ? fatigue.number : null,
  };
}

function parseExercise(
  sheet: WorkSheet,
  sheetName: string,
  row: number,
  block: DayBlock,
  mapping: WorkbookMapping,
  lookup: Map<string, string[]>,
  issues: IssueLists,
): NormalizedExercise | null {
  const exerciseRead = cellAt(
    sheet,
    cellAddress(mapping.columns.exercise, row),
    sheetName,
    mapping,
    issues,
  );
  const exerciseName = textOf(exerciseRead, mapping);
  if (
    !exerciseName ||
    exerciseName === mapping.labels.memo ||
    exerciseName.startsWith("☐")
  ) {
    return null;
  }
  const setCountRead = integerOf(
    cellAt(
      sheet,
      cellAddress(mapping.columns.setCount, row),
      sheetName,
      mapping,
      issues,
    ),
    mapping,
  );
  const setCount = setCountRead.number;
  if (
    !setCountRead.valid ||
    setCount === null ||
    setCount < 1 ||
    setCount > mapping.columns.sets.length
  ) {
    addIssue(
      issues,
      "errors",
      "invalid_set_count",
      location(sheetName, `A${row}:M${row}`),
    );
    return null;
  }
  const matches = lookup.get(`${block.dayName}\u0000${exerciseName}`) ?? [];
  if (matches.length === 0) {
    addIssue(
      issues,
      "errors",
      "unknown_exercise",
      location(sheetName, `A${row}`),
    );
  }
  if (matches.length > 1) {
    addIssue(
      issues,
      "errors",
      "ambiguous_exercise",
      location(sheetName, `A${row}`),
    );
  }
  const techniqueRead = cellAt(
    sheet,
    cellAddress(mapping.columns.technique, row),
    sheetName,
    mapping,
    issues,
  );
  const technique = textOf(techniqueRead, mapping);
  const techniques: NormalizedTechnique[] = technique
    ? [
        {
          sourceKey: `${sheetName}:row-${row}:technique`,
          source: location(
            sheetName,
            cellAddress(mapping.columns.technique, row),
          ),
          ruleSnapshot: technique,
          status: "recorded",
          provenance: sourceProvenance(
            sheetName,
            cellAddress(mapping.columns.technique, row),
            Boolean(techniqueRead.cell?.f && techniqueRead.value !== null),
            null,
          ),
        },
      ]
    : [];
  const note = textOf(
    cellAt(
      sheet,
      cellAddress(mapping.columns.note, row),
      sheetName,
      mapping,
      issues,
    ),
    mapping,
  );
  const sets = Array.from({ length: setCount }, (_, setIndex) =>
    parseSet(sheet, sheetName, row, setIndex, exerciseName, mapping, issues),
  );
  const recommendation = {
    setCount,
    repTarget: textOf(
      cellAt(
        sheet,
        cellAddress(mapping.columns.repTarget, row),
        sheetName,
        mapping,
        issues,
      ),
      mapping,
    ),
    targetRpe: textOf(
      cellAt(
        sheet,
        cellAddress(mapping.columns.targetRpe, row),
        sheetName,
        mapping,
        issues,
      ),
      mapping,
    ),
    rest: textOf(
      cellAt(
        sheet,
        cellAddress(mapping.columns.rest, row),
        sheetName,
        mapping,
        issues,
      ),
      mapping,
    ),
  };
  return {
    sourceKey: `${sheetName}:row-${row}`,
    source: location(sheetName, `A${row}:M${row}`),
    formulaResult: Boolean(exerciseRead.cell?.f && exerciseRead.value !== null),
    slotKey: matches.length === 1 ? (matches[0] ?? null) : null,
    exerciseName,
    orderIndex: row,
    recommendation,
    sets,
    techniques,
    note,
  };
}

function parseBlock(
  sheet: WorkSheet,
  sheetName: string,
  block: DayBlock,
  mapping: WorkbookMapping,
  lookup: Map<string, string[]>,
  date1904: boolean,
  issues: IssueLists,
): NormalizedSession | null {
  let dateRow: number | null = null;
  let exerciseHeaderRow: number | null = null;
  let memoRow: number | null = null;
  for (let row = block.startRow; row < block.endRow; row += 1) {
    const first = readTextAt(
      sheet,
      sheetName,
      mapping.columns.exercise,
      row,
      mapping,
      issues,
    );
    if (first === mapping.labels.date) dateRow = row;
    if (first === mapping.labels.exerciseHeader) exerciseHeaderRow = row;
    if (first === mapping.labels.memo) memoRow = row;
  }
  if (dateRow === null || exerciseHeaderRow === null) {
    addIssue(
      issues,
      "errors",
      "unmapped_day",
      location(sheetName, `A${block.startRow}:M${block.endRow - 1}`),
    );
    return null;
  }
  const parsedDate = parseDate(
    sheet,
    sheetName,
    dateRow,
    mapping,
    date1904,
    issues,
  );
  const readiness = parseReadiness(sheet, sheetName, dateRow, mapping, issues);
  const exercises: NormalizedExercise[] = [];
  for (
    let row = exerciseHeaderRow + 1;
    row < (memoRow ?? block.endRow);
    row += 1
  ) {
    const exercise = parseExercise(
      sheet,
      sheetName,
      row,
      block,
      mapping,
      lookup,
      issues,
    );
    if (exercise) exercises.push(exercise);
  }
  const reviewNote =
    memoRow === null
      ? null
      : textOf(
          cellAt(
            sheet,
            cellAddress(mapping.columns.memo, memoRow),
            sheetName,
            mapping,
            issues,
          ),
          mapping,
        );
  return {
    sourceKey: `${sheetName}:day-${block.day}`,
    source: location(sheetName, `A${block.startRow}:M${block.endRow - 1}`),
    sheet: sheetName,
    week: block.week,
    day: block.day,
    dayName: block.dayName,
    date: parsedDate.date,
    datePrecision: parsedDate.date ? "day" : null,
    readiness: {
      bodyWeightGrams: readiness.bodyWeightGrams,
      sleep: null,
      fatigue: null,
    },
    sourceReadiness: {
      sleepHours: readiness.sleepHours,
      fatigueOutOfTen: readiness.fatigueOutOfTen,
    },
    reviewNote,
    exercises,
  };
}

function countImport(
  sessions: readonly NormalizedSession[],
  issues: IssueLists,
) {
  let exercises = 0;
  let sets = 0;
  let completedSets = 0;
  let missingSets = 0;
  let techniques = 0;
  for (const session of sessions) {
    exercises += session.exercises.length;
    for (const exercise of session.exercises) {
      sets += exercise.sets.length;
      completedSets += exercise.sets.filter(
        (set) => set.status === "completed",
      ).length;
      missingSets += exercise.sets.filter(
        (set) => set.status === "missing",
      ).length;
      techniques += exercise.techniques.length;
    }
  }
  return {
    sessions: sessions.length,
    exercises,
    sets,
    completedSets,
    missingSets,
    techniques,
    warnings: issues.warnings.length,
    errors: issues.errors.length,
  };
}

export function parseXlsxBuffer(
  buffer: Uint8Array,
  sourceHash: string,
  inputMapping: WorkbookMapping,
): NormalizedImport {
  const mapping = workbookMappingSchema.parse(inputMapping);
  const workbook = XLSX.read(buffer, {
    type: "array",
    cellFormula: true,
    cellDates: false,
    cellNF: true,
  });
  const issues: IssueLists = { warnings: [], errors: [] };
  const lookup = exerciseLookup(workbook, mapping, issues);
  const weekPattern = new RegExp(mapping.weekSheetPattern);
  const sessions: NormalizedSession[] = [];
  const sheetCounts: Record<string, number> = {};
  const weekCounts: Record<string, number> = {};
  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);

  for (const sheetName of workbook.SheetNames) {
    const sheetMatch = weekPattern.exec(sheetName);
    if (!sheetMatch) continue;
    const week = Number(sheetMatch.groups?.week ?? sheetMatch[1]);
    const sheet = workbook.Sheets[sheetName];
    if (!sheet || !Number.isInteger(week)) {
      addIssue(issues, "errors", "unmapped_week", location(sheetName, "A1"));
      continue;
    }
    const blocks = findDayBlocks(sheet, sheetName, week, mapping, issues);
    const parsed = blocks
      .map((block) =>
        parseBlock(sheet, sheetName, block, mapping, lookup, date1904, issues),
      )
      .filter((session): session is NormalizedSession => session !== null);
    sessions.push(...parsed);
    sheetCounts[sheetName] = parsed.length;
    weekCounts[String(week)] = (weekCounts[String(week)] ?? 0) + parsed.length;
  }

  return {
    schemaVersion: 1,
    sourceHash,
    sessions,
    warnings: issues.warnings,
    errors: issues.errors,
    counts: countImport(sessions, issues),
    sheetCounts,
    weekCounts,
  };
}
