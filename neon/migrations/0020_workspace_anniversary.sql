-- Migration 0020: Shared Couple Anniversary Date for Together / Milestone Tracker

ALTER TABLE workspaces
  ADD COLUMN IF NOT EXISTS anniversary_date DATE;
