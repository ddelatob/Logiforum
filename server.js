import express from "express";
import { pool, initDb } from "./db.js";

const app = express();
const PORT = 3000;

app.use(express.json());

app.use(express.static("public"));

// let subThreads = [
//   {
//     id: 1,
//     superThreadId: 1,
//     title: "How do AND gates work?",
//     author: "user1",
//     topic: "Logic Gates",
//   },
//   {
//     id: 2,
//     superThreadId: 1,
//     title: "Verilog vs VHDL",
//     author: "user2",
//     topic: "Verilog / VHDL",
//   },
// ];

// let superthreads = [
//   {
//     id: 1,
//     title: "Digital Logic & Gate Design",
//     numSubThreads: 2,
//   },
//   {
//     id: 2,
//     title: "Sequential Circuits & Flip-Flops",
//     numSubThreads: 0,
//   },
// ];

app.get("/api/subthreads", async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.max(parseInt(req.query.limit, 10) || 5, 1);
    const superThreadId = req.query.superThread
      ? parseInt(req.query.superThread, 10)
      : null;
    const offset = (page - 1) * limit;

    if (superThreadId == null || Number.isNaN(superThreadId)) {
      return res.json({ subThreads: [], totalPages: 0 });
    }

    const countResult = await pool.query(
      `
    SELECT COUNT(*)::int AS total
    FROM subthreads
    WHERE super_thread_id = $1
  `,
      [superThreadId],
    );

    const total = countResult.rows[0].total;

    const postResult = await pool.query(
      `
    SELECT id, super_thread_id AS "superThreadId", title, body, author
    FROM subthreads
    WHERE super_thread_id = $1
    ORDER BY id DESC
    LIMIT $2 OFFSET $3
  `,
      [superThreadId, limit, offset],
    );

    res.json({
      subThreads: postResult.rows,
      totalPages: Math.ceil(total / limit),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ eror: "Failed to load subthreads" });
  }
});

app.post("/api/subthreads", (req, res) => {
  const { title, superThreadId, author, topic, body} = req.body;
  const newPost = { id: Date.now(), superThreadId, title, author, topic };
  subThreads.unshift(newPost);
  res.status(201).json(newPost);
});

app.post("/api/superthreads", (req, res) => {
  const title = req.body.title;
  const newSuperThread = { id: Date.now(), title, subThreads: [] };
  subThreads.unshift(newSuperThread);
  res.status(201).json(newPost);
});

// app.get("/api/superthreads", (req, res) => {
//   res.json({ superthreads });
// });

app.get("/api/superthreads", async (req, res) => {
  try {
    const { rows } = await pool.query(`
        SELECT
          st.id,
          st.title,
          COUNT(sub.id)::int AS "numSubThreads"
        FROM superthreads st
        LEFT JOIN subthreads sub ON sub.super_thread_id = st.id
        GROUP BY st.id
        ORDER BY st.id, st.title ASC
      `);
    res.json({ superthreads: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to load superthreads" });
  }
});

await initDb();
app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
