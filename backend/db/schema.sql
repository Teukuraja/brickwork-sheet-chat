-- Pure PostgreSQL schema for rapi (Neon.tech compatible)

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL DEFAULT '',
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('admin', 'pengaju', 'pemeriksa', 'penyetuju', 'keuangan', 'direktur')),
  UNIQUE (user_id, role)
);
CREATE INDEX IF NOT EXISTS user_roles_user_idx ON user_roles(user_id);

CREATE TABLE IF NOT EXISTS projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  name text NOT NULL,
  client text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  po_value numeric NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'aktif' CHECK (status IN ('aktif', 'ditutup')),
  start_date date,
  end_date date,
  is_rap_locked boolean NOT NULL DEFAULT false,
  baseline_rap_total numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS is_rap_locked boolean NOT NULL DEFAULT false;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS baseline_rap_total numeric NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS budget_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  group_name text NOT NULL,
  description text NOT NULL,
  unit_amount numeric NOT NULL DEFAULT 1,
  volume numeric NOT NULL DEFAULT 1,
  unit text NOT NULL DEFAULT 'LS',
  unit_price numeric NOT NULL DEFAULT 0,
  total_price numeric NOT NULL DEFAULT 0,
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS budget_items_project_idx ON budget_items(project_id);

CREATE SEQUENCE IF NOT EXISTS pr_number_seq START 1;

CREATE TABLE IF NOT EXISTS purchase_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE DEFAULT ('PR-' || lpad(nextval('pr_number_seq')::text, 3, '0')),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  budget_item_id uuid REFERENCES budget_items(id) ON DELETE RESTRICT,
  title text NOT NULL,
  transaction_type text NOT NULL DEFAULT 'Direct' CHECK (transaction_type IN ('Direct', 'Advance')),
  vendor_name text NOT NULL DEFAULT '',
  bank_name text NOT NULL DEFAULT '',
  bank_account text NOT NULL DEFAULT '',
  requested_by uuid NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'Diajukan' CHECK (status IN ('Diajukan', 'Dicek', 'Disetujui', 'Ditransfer', 'Closed', 'Ditolak', 'Dibatalkan')),
  reject_reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pr_project_idx ON purchase_requests(project_id);
CREATE INDEX IF NOT EXISTS pr_status_idx ON purchase_requests(status);
CREATE INDEX IF NOT EXISTS pr_requested_by_idx ON purchase_requests(requested_by);

CREATE TABLE IF NOT EXISTS pr_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pr_id uuid NOT NULL REFERENCES purchase_requests(id) ON DELETE CASCADE,
  budget_item_id uuid REFERENCES budget_items(id) ON DELETE RESTRICT,
  description text NOT NULL,
  qty numeric NOT NULL DEFAULT 1,
  unit text NOT NULL DEFAULT 'pcs',
  price numeric NOT NULL DEFAULT 0,
  vendor_name text NOT NULL DEFAULT '',
  remarks text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS pr_items_pr_idx ON pr_items(pr_id);
CREATE INDEX IF NOT EXISTS pr_items_budget_idx ON pr_items(budget_item_id);

CREATE TABLE IF NOT EXISTS pr_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pr_id uuid NOT NULL REFERENCES purchase_requests(id) ON DELETE CASCADE,
  actor uuid NOT NULL REFERENCES users(id),
  role_label text NOT NULL DEFAULT '',
  to_status text NOT NULL CHECK (to_status IN ('Diajukan', 'Dicek', 'Disetujui', 'Ditransfer', 'Closed', 'Ditolak', 'Dibatalkan')),
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pr_approvals_pr_idx ON pr_approvals(pr_id);

CREATE TABLE IF NOT EXISTS pr_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pr_id uuid NOT NULL REFERENCES purchase_requests(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'nota' CHECK (kind IN ('nota', 'dokumen_ttd', 'bukti_transfer', 'bukti_pengembalian', 'surat_tanpa_nota')),
  drive_file_id text NOT NULL,
  drive_web_link text NOT NULL DEFAULT '',
  file_name text NOT NULL,
  mime_type text NOT NULL DEFAULT 'application/octet-stream',
  uploaded_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pr_attachments_pr_idx ON pr_attachments(pr_id);

CREATE TABLE IF NOT EXISTS pr_closings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pr_id uuid NOT NULL UNIQUE REFERENCES purchase_requests(id) ON DELETE RESTRICT,
  received numeric NOT NULL DEFAULT 0,
  spent numeric NOT NULL DEFAULT 0,
  settlement text NOT NULL DEFAULT 'nihil' CHECK (settlement IN ('dikembalikan', 'dibawa', 'nihil')),
  settlement_ref text NOT NULL DEFAULT '',
  carry_to_pr text NOT NULL DEFAULT '',
  doc_checklist jsonb NOT NULL DEFAULT '{}'::jsonb,
  director_overbudget_note text,
  closed_by uuid NOT NULL REFERENCES users(id),
  closed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pr_closing_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pr_id uuid NOT NULL REFERENCES purchase_requests(id) ON DELETE CASCADE,
  source_date date,
  source_name text NOT NULL DEFAULT '',
  received_by text NOT NULL DEFAULT '',
  payment_slip_no text NOT NULL DEFAULT '',
  amount numeric NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS pr_closing_sources_pr_idx ON pr_closing_sources(pr_id);

CREATE TABLE IF NOT EXISTS pr_closing_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pr_id uuid NOT NULL REFERENCES purchase_requests(id) ON DELETE CASCADE,
  budget_item_id uuid REFERENCES budget_items(id) ON DELETE RESTRICT,
  spend_date date,
  description text NOT NULL DEFAULT '',
  payment_to text NOT NULL DEFAULT '',
  qty numeric NOT NULL DEFAULT 1,
  unit_price numeric NOT NULL DEFAULT 0,
  amount numeric NOT NULL DEFAULT 0,
  remarks text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS pr_closing_items_pr_idx ON pr_closing_items(pr_id);
CREATE INDEX IF NOT EXISTS pr_closing_items_budget_idx ON pr_closing_items(budget_item_id);

CREATE TABLE IF NOT EXISTS workers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  kloter text NOT NULL DEFAULT '',
  origin text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  position text NOT NULL DEFAULT '',
  daily_allowance numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS workers_project_idx ON workers(project_id);

CREATE TABLE IF NOT EXISTS worker_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  worker_id uuid NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('uang_saku', 'transport', 'kasbon')),
  amount numeric NOT NULL CHECK (amount > 0),
  paid_at timestamptz NOT NULL DEFAULT now(),
  note text,
  created_by uuid REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS worker_payments_worker_idx ON worker_payments(worker_id);
CREATE INDEX IF NOT EXISTS worker_payments_project_idx ON worker_payments(project_id);

CREATE TABLE IF NOT EXISTS activity_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES users(id),
  table_name text NOT NULL,
  action text NOT NULL,
  record_id uuid,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS activity_log_created_idx ON activity_log(created_at DESC);

CREATE TABLE IF NOT EXISTS vendors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  bank_name text NOT NULL DEFAULT '',
  bank_account text NOT NULL DEFAULT '',
  account_holder text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS budget_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  budget_item_id uuid REFERENCES budget_items(id) ON DELETE SET NULL,
  old_total numeric NOT NULL DEFAULT 0,
  new_total numeric NOT NULL DEFAULT 0,
  reason text NOT NULL,
  approved_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS budget_revisions_project_idx ON budget_revisions(project_id);

CREATE TABLE IF NOT EXISTS brick_zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  area text NOT NULL,
  material text NOT NULL DEFAULT '',
  brick_size_a text NOT NULL DEFAULT '',
  brick_size_b text NOT NULL DEFAULT '',
  meter_from numeric NOT NULL DEFAULT 0,
  meter_to numeric NOT NULL DEFAULT 0,
  ring_actual numeric NOT NULL DEFAULT 0,
  position text NOT NULL DEFAULT 'BOTTOM' CHECK (position IN ('BOTTOM', 'UPPER')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS brick_zones_project_idx ON brick_zones(project_id);

CREATE TABLE IF NOT EXISTS brick_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  zone_id uuid NOT NULL REFERENCES brick_zones(id) ON DELETE CASCADE,
  log_date date NOT NULL DEFAULT current_date,
  shift text NOT NULL DEFAULT 'Day' CHECK (shift IN ('Day', 'Night')),
  rings_done numeric NOT NULL DEFAULT 0 CHECK (rings_done >= 0),
  notes text NOT NULL DEFAULT '',
  recorded_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE brick_logs ADD COLUMN IF NOT EXISTS zone_id uuid REFERENCES brick_zones(id) ON DELETE CASCADE;
ALTER TABLE brick_logs ADD COLUMN IF NOT EXISTS shift text NOT NULL DEFAULT 'Day';
ALTER TABLE brick_logs ADD COLUMN IF NOT EXISTS rings_done numeric NOT NULL DEFAULT 0;
ALTER TABLE brick_logs ADD COLUMN IF NOT EXISTS notes text NOT NULL DEFAULT '';
ALTER TABLE brick_logs ADD COLUMN IF NOT EXISTS recorded_by uuid REFERENCES users(id);
CREATE INDEX IF NOT EXISTS brick_logs_zone_idx ON brick_logs(zone_id);
