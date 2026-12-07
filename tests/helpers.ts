import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));

export function fixture(name: string): string {
	return readFileSync(join(HERE, "fixtures", name), "utf8").trim();
}
