SELECT sbt.title
FROM subthreads sbt
JOIN superthreads spt
  ON sbt.super_thread_id = spt.id;