import fs from "fs";

const SUPERTHREAD_ID = 1; 
const rows = JSON.parse(fs.readFileSync("more_seed_data.json", "utf8"));

const escapeSql = (val) => String(val).replace(/'/g, "''");

const valuesSql = rows
  .map(
    (r) =>
      `  (${SUPERTHREAD_ID}, '${escapeSql(r.title)}', '${escapeSql(r.topic)}', '${escapeSql(r.body)}')`
  )
  .join(",\n");

const sql = `INSERT INTO subthreads (superthread_id, title, topic, body)\nVALUES\n${valuesSql};\n`;

fs.writeFileSync("insert_subthreads.sql", sql, "utf8");
console.log(`Generated ${rows.length} rows in insert_subthreads.sql`);