import "server-only";

import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";

import * as schema from "@/lib/db/schema";

import type { TableInfo } from "./boards/data";
import type { TableColumn } from "./types";

/**
 * Reads the Drizzle schema into plain table descriptions for the data
 * model board. Runs on the server when the page renders (no database
 * connection: it only inspects the table objects).
 */
export function readSchema(): TableInfo[] {
  const tables: TableInfo[] = [];
  for (const value of Object.values(schema)) {
    if (!is(value, PgTable)) continue;
    const config = getTableConfig(value);
    const fkColumns = new Set<string>();
    const refs: TableInfo["refs"] = [];
    for (const fk of config.foreignKeys) {
      const reference = fk.reference();
      const target = getTableConfig(reference.foreignTable).name;
      for (const column of reference.columns) {
        fkColumns.add(column.name);
        refs.push({ column: column.name, table: target, onDelete: fk.onDelete });
      }
    }
    const pkColumns = new Set([
      ...config.columns.filter((c) => c.primary).map((c) => c.name),
      ...config.primaryKeys.flatMap((pk) => pk.columns.map((c) => c.name)),
    ]);
    const uniqueIndexes = config.indexes.filter((i) => i.config.unique);
    const uqColumns = new Set([
      ...config.columns.filter((c) => c.isUnique).map((c) => c.name),
      ...uniqueIndexes.flatMap((i) => (i.config.columns.length === 1 ? i.config.columns.map((c) => ("name" in c ? String(c.name) : "")) : [])),
    ]);
    const columns: TableColumn[] = config.columns.map((c) => ({
      name: c.name,
      type: shortType(c.getSQLType()),
      key: pkColumns.has(c.name) ? "pk" : fkColumns.has(c.name) ? "fk" : uqColumns.has(c.name) ? "uq" : undefined,
    }));
    tables.push({ name: config.name, columns, refs, uniques: uniqueIndexes.map((i) => i.config.name ?? "unique index") });
  }
  return tables.sort((a, b) => a.name.localeCompare(b.name));
}

function shortType(type: string): string {
  return type.replace("timestamp with time zone", "timestamptz").replace("integer", "int");
}
