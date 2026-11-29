-- Superthreads
INSERT INTO superthreads (title) VALUES
  ('Digital Logic & Gate Design'),
  ('Verilog & SystemVerilog'),
  ('Timing, CDC & Synthesis');

-- Subthreads (super_thread_id 1..3)
INSERT INTO subthreads (super_thread_id, title, topic, body, author) VALUES
  (1, 'Why use NAND/NOR universal gates in real silicon?', 'Logic Gates', 'Standard cells often favor NAND and NOR over complex compound gates—how do fan-in limits affect that in practice?', 'gatekeeper'),
  (1, 'Karnaugh maps vs. Quine-McCluskey for 5+ variables', 'Boolean Algebra', 'K-maps get messy fast past four variables. When do you switch to tabular minimization or logic synthesis tools?', 'karnaugh_fan'),
  (1, 'Propagation delay vs. contamination delay on latches', 'Timing Basics', 'I keep mixing up t_pd and t_cd when checking setup and hold margins. Any clean mental model?', 'clock_edge'),

  (2, 'Blocking (=) vs. non-blocking (<=) in always blocks', 'Verilog / VHDL', 'Classic pitfall: using = inside sequential logic and getting simulation mismatches. What rules of thumb do you enforce in code reviews?', 'rtl_smith'),
  (2, 'Parameterized modules with generate blocks', 'RTL Design', 'Trying to scale a FIFO width and pipeline depth cleanly without duplicating assign statements.', 'bus_width'),
  (2, 'Handling X-propagation in testbenches', 'Verification', 'Unreset registers causing Xs downstream—how do you debug them quickly in waveform viewers?', 'wave_watcher'),
  (2, 'Signed vs. unsigned bit truncation gotchas', 'Verilog / VHDL', 'Lost top bits on a multiplication result because intermediate width was too narrow.', 'bit_slicer'),

  (3, 'Two-flop synchronizer limits for multi-bit buses', 'Clock Domain Crossing', 'A two-FF sync works for a single flag, but fails for multi-bit counters. Do you reach for async FIFOs or Gray code?', 'cdc_ninja'),
  (3, 'Fixing setup violations without hurting hold time', 'Static Timing', 'Pipelining helped setup on a long data path, then hold failed on a short path. How do you balance both?', 'sta_nerd');