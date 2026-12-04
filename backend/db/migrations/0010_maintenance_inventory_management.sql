CREATE SEQUENCE maintenance_task_code_seq START 1;
CREATE SEQUENCE maintenance_schedule_code_seq START 1;
CREATE SEQUENCE asset_tag_seq START 1;
CREATE SEQUENCE inventory_item_code_seq START 1;
CREATE SEQUENCE inventory_delivery_code_seq START 1;
CREATE SEQUENCE inventory_consumption_code_seq START 1;

CREATE TABLE asset_categories (
  category_key TEXT PRIMARY KEY,
  display_name VARCHAR(80) NOT NULL UNIQUE,
  active BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT asset_category_key_check
    CHECK (category_key ~ '^[a-z0-9_]{2,40}$'),
  CONSTRAINT asset_category_name_check
    CHECK (length(btrim(display_name)) BETWEEN 2 AND 80)
);

INSERT INTO asset_categories (category_key, display_name)
VALUES
  ('mobility_aid', 'Mobility aid'),
  ('medical_equipment', 'Medical equipment'),
  ('bed_furniture', 'Bed and furniture'),
  ('appliance', 'Appliance'),
  ('kitchen_equipment', 'Kitchen equipment'),
  ('it_office', 'IT and office'),
  ('facility_equipment', 'Facility equipment'),
  ('other', 'Other');

CREATE TABLE assets (
  id UUID PRIMARY KEY,
  asset_tag VARCHAR(16) NOT NULL UNIQUE,
  name VARCHAR(160) NOT NULL,
  category_key TEXT NOT NULL REFERENCES asset_categories (category_key)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  category_other_detail VARCHAR(100),
  serial_number VARCHAR(120),
  brand VARCHAR(100),
  model VARCHAR(100),
  acquisition_method TEXT NOT NULL,
  acquisition_other_detail VARCHAR(100),
  acquired_on DATE NOT NULL,
  value_php NUMERIC(12, 2),
  warranty_until DATE,
  room_id UUID REFERENCES rooms (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  resident_id UUID REFERENCES residents (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  other_location VARCHAR(120),
  condition TEXT NOT NULL DEFAULT 'good',
  status TEXT NOT NULL DEFAULT 'in_service',
  notes TEXT,
  created_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT asset_tag_check CHECK (asset_tag ~ '^AST-[0-9]{4,}$'),
  CONSTRAINT asset_name_check CHECK (length(btrim(name)) BETWEEN 2 AND 160),
  CONSTRAINT asset_category_other_check CHECK (
    (category_key = 'other' AND length(btrim(coalesce(category_other_detail, ''))) BETWEEN 2 AND 100)
    OR (category_key <> 'other' AND category_other_detail IS NULL)
  ),
  CONSTRAINT asset_acquisition_method_check
    CHECK (acquisition_method IN ('purchased', 'donated', 'other')),
  CONSTRAINT asset_acquisition_other_check CHECK (
    (acquisition_method = 'other'
      AND length(btrim(coalesce(acquisition_other_detail, ''))) BETWEEN 2 AND 100)
    OR (acquisition_method <> 'other' AND acquisition_other_detail IS NULL)
  ),
  CONSTRAINT asset_value_check CHECK (value_php IS NULL OR value_php >= 0),
  CONSTRAINT asset_warranty_check CHECK (warranty_until IS NULL OR warranty_until >= acquired_on),
  CONSTRAINT asset_condition_check CHECK (condition IN ('good', 'fair', 'poor')),
  CONSTRAINT asset_status_check
    CHECK (status IN ('in_service', 'under_maintenance', 'out_of_service', 'disposed')),
  CONSTRAINT asset_location_check
    CHECK (room_id IS NOT NULL OR length(btrim(coalesce(other_location, ''))) BETWEEN 2 AND 120),
  CONSTRAINT asset_notes_check
    CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 2 AND 2000)
);

CREATE INDEX assets_status_category_idx ON assets (status, category_key, name);
CREATE INDEX assets_room_idx ON assets (room_id) WHERE room_id IS NOT NULL;
CREATE INDEX assets_resident_idx ON assets (resident_id) WHERE resident_id IS NOT NULL;

CREATE TABLE maintenance_schedules (
  id UUID PRIMARY KEY,
  schedule_code VARCHAR(16) NOT NULL UNIQUE,
  title VARCHAR(160) NOT NULL,
  task_type VARCHAR(60) NOT NULL,
  task_type_other_detail VARCHAR(100),
  applies_to TEXT NOT NULL,
  room_id UUID REFERENCES rooms (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  asset_id UUID REFERENCES assets (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  recurrence TEXT NOT NULL,
  weekday SMALLINT,
  day_of_month SMALLINT,
  interval_days SMALLINT,
  starts_on DATE NOT NULL,
  ends_on DATE,
  assigned_to UUID REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  instructions TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT maintenance_schedule_code_check CHECK (schedule_code ~ '^SCH-[0-9]{3,}$'),
  CONSTRAINT maintenance_schedule_title_check CHECK (length(btrim(title)) BETWEEN 2 AND 160),
  CONSTRAINT maintenance_schedule_type_check CHECK (length(btrim(task_type)) BETWEEN 2 AND 60),
  CONSTRAINT maintenance_schedule_type_other_check CHECK (
    (task_type = 'other' AND length(btrim(coalesce(task_type_other_detail, ''))) BETWEEN 2 AND 100)
    OR (task_type <> 'other' AND task_type_other_detail IS NULL)
  ),
  CONSTRAINT maintenance_schedule_target_check CHECK (
    (applies_to = 'all_rooms' AND room_id IS NULL AND asset_id IS NULL)
    OR (applies_to = 'room' AND room_id IS NOT NULL AND asset_id IS NULL)
    OR (applies_to = 'asset' AND room_id IS NULL AND asset_id IS NOT NULL)
    OR (applies_to = 'facility' AND room_id IS NULL AND asset_id IS NULL)
  ),
  CONSTRAINT maintenance_schedule_applies_to_check
    CHECK (applies_to IN ('all_rooms', 'room', 'asset', 'facility')),
  CONSTRAINT maintenance_schedule_recurrence_check CHECK (
    (recurrence = 'weekly' AND weekday BETWEEN 0 AND 6 AND day_of_month IS NULL AND interval_days IS NULL)
    OR (recurrence = 'monthly' AND day_of_month BETWEEN 1 AND 31 AND weekday IS NULL AND interval_days IS NULL)
    OR (recurrence = 'every_n_days' AND interval_days BETWEEN 1 AND 365 AND weekday IS NULL AND day_of_month IS NULL)
  ),
  CONSTRAINT maintenance_schedule_dates_check
    CHECK (ends_on IS NULL OR ends_on >= starts_on),
  CONSTRAINT maintenance_schedule_instructions_check
    CHECK (length(instructions) <= 2000)
);

CREATE INDEX maintenance_schedules_active_idx
  ON maintenance_schedules (starts_on, ends_on)
  WHERE active;

CREATE TABLE maintenance_tasks (
  id UUID PRIMARY KEY,
  task_code VARCHAR(16) NOT NULL UNIQUE,
  title VARCHAR(160) NOT NULL,
  task_type VARCHAR(60) NOT NULL,
  task_type_other_detail VARCHAR(100),
  origin TEXT NOT NULL,
  schedule_id UUID REFERENCES maintenance_schedules (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  room_id UUID REFERENCES rooms (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  asset_id UUID REFERENCES assets (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  priority TEXT NOT NULL DEFAULT 'medium',
  due_on DATE NOT NULL,
  assigned_to UUID REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  details TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  completed_by UUID REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  completed_at TIMESTAMPTZ,
  completion_note TEXT,
  created_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT maintenance_task_code_check CHECK (task_code ~ '^MT-[0-9]{3,}$'),
  CONSTRAINT maintenance_task_title_check CHECK (length(btrim(title)) BETWEEN 2 AND 160),
  CONSTRAINT maintenance_task_type_check CHECK (length(btrim(task_type)) BETWEEN 2 AND 60),
  CONSTRAINT maintenance_task_type_other_check CHECK (
    (task_type = 'other' AND length(btrim(coalesce(task_type_other_detail, ''))) BETWEEN 2 AND 100)
    OR (task_type <> 'other' AND task_type_other_detail IS NULL)
  ),
  CONSTRAINT maintenance_task_origin_check
    CHECK (origin IN ('scheduled', 'issue_report', 'one_time')),
  CONSTRAINT maintenance_task_schedule_check
    CHECK ((origin = 'scheduled') = (schedule_id IS NOT NULL)),
  CONSTRAINT maintenance_task_priority_check
    CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  CONSTRAINT maintenance_task_details_check CHECK (length(btrim(details)) BETWEEN 2 AND 4000),
  CONSTRAINT maintenance_task_status_check
    CHECK (status IN ('open', 'in_progress', 'completed', 'cancelled')),
  CONSTRAINT maintenance_task_completion_check CHECK (
    (status = 'completed' AND completed_by IS NOT NULL AND completed_at IS NOT NULL
      AND length(btrim(coalesce(completion_note, ''))) BETWEEN 2 AND 2000)
    OR (status <> 'completed' AND completed_by IS NULL AND completed_at IS NULL AND completion_note IS NULL)
  )
);

CREATE INDEX maintenance_tasks_due_status_idx ON maintenance_tasks (due_on, status);
CREATE INDEX maintenance_tasks_assigned_status_idx
  ON maintenance_tasks (assigned_to, status, due_on)
  WHERE assigned_to IS NOT NULL;
CREATE INDEX maintenance_tasks_asset_idx ON maintenance_tasks (asset_id, created_at DESC)
  WHERE asset_id IS NOT NULL;
CREATE INDEX maintenance_tasks_room_idx ON maintenance_tasks (room_id, due_on)
  WHERE room_id IS NOT NULL;

CREATE UNIQUE INDEX maintenance_scheduled_task_room_unique_idx
  ON maintenance_tasks (schedule_id, room_id, due_on)
  WHERE origin = 'scheduled' AND room_id IS NOT NULL;
CREATE UNIQUE INDEX maintenance_scheduled_task_asset_unique_idx
  ON maintenance_tasks (schedule_id, asset_id, due_on)
  WHERE origin = 'scheduled' AND asset_id IS NOT NULL;
CREATE UNIQUE INDEX maintenance_scheduled_task_facility_unique_idx
  ON maintenance_tasks (schedule_id, due_on)
  WHERE origin = 'scheduled' AND room_id IS NULL AND asset_id IS NULL;

CREATE TABLE maintenance_task_history (
  id UUID PRIMARY KEY,
  task_id UUID NOT NULL REFERENCES maintenance_tasks (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  previous_status TEXT,
  new_status TEXT,
  note VARCHAR(2000),
  changed_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT maintenance_task_history_event_check
    CHECK (event_type IN ('created', 'started', 'completed', 'cancelled', 'reopened', 'updated')),
  CONSTRAINT maintenance_task_history_previous_status_check
    CHECK (previous_status IS NULL OR previous_status IN ('open', 'in_progress', 'completed', 'cancelled')),
  CONSTRAINT maintenance_task_history_new_status_check
    CHECK (new_status IS NULL OR new_status IN ('open', 'in_progress', 'completed', 'cancelled')),
  CONSTRAINT maintenance_task_history_note_check
    CHECK (note IS NULL OR length(btrim(note)) BETWEEN 2 AND 2000)
);

CREATE INDEX maintenance_task_history_task_idx
  ON maintenance_task_history (task_id, created_at DESC);

CREATE TABLE asset_status_history (
  id UUID PRIMARY KEY,
  asset_id UUID NOT NULL REFERENCES assets (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  previous_status TEXT,
  new_status TEXT NOT NULL,
  note VARCHAR(1000),
  changed_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT asset_history_previous_status_check CHECK (
    previous_status IS NULL
    OR previous_status IN ('in_service', 'under_maintenance', 'out_of_service', 'disposed')
  ),
  CONSTRAINT asset_history_new_status_check
    CHECK (new_status IN ('in_service', 'under_maintenance', 'out_of_service', 'disposed')),
  CONSTRAINT asset_history_note_check
    CHECK (note IS NULL OR length(btrim(note)) BETWEEN 2 AND 1000)
);

CREATE INDEX asset_status_history_asset_idx
  ON asset_status_history (asset_id, created_at DESC);

CREATE TABLE inventory_supply_categories (
  category_key TEXT PRIMARY KEY,
  display_name VARCHAR(80) NOT NULL UNIQUE,
  description VARCHAR(240) NOT NULL DEFAULT '',
  tracks_expiry BOOLEAN NOT NULL DEFAULT false,
  expiry_alert_days SMALLINT,
  active BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT supply_category_key_check CHECK (category_key ~ '^[a-z0-9_]{2,40}$'),
  CONSTRAINT supply_category_name_check
    CHECK (length(btrim(display_name)) BETWEEN 2 AND 80),
  CONSTRAINT supply_category_description_check CHECK (length(description) <= 240),
  CONSTRAINT supply_category_expiry_check CHECK (
    (tracks_expiry AND expiry_alert_days BETWEEN 1 AND 365)
    OR (NOT tracks_expiry AND expiry_alert_days IS NULL)
  )
);

INSERT INTO inventory_supply_categories
  (category_key, display_name, description, tracks_expiry, expiry_alert_days)
VALUES
  ('food', 'Food', 'Kitchen staples, canned goods, milk and beverages', true, 30),
  ('medicines', 'Medicines', 'Stocked medicines dispensed by the nurse', true, 60),
  ('toiletries', 'Toiletries', 'Personal hygiene supplies', false, NULL),
  ('care_products', 'Care Products', 'Diapers, underpads, gloves, masks and skin care', true, 60),
  ('other_supplies', 'Other Supplies', 'Cleaning and household supplies', false, NULL);

CREATE TABLE inventory_units (
  unit_key TEXT PRIMARY KEY,
  display_name VARCHAR(40) NOT NULL UNIQUE,
  symbol VARCHAR(16) NOT NULL UNIQUE,
  measure_type TEXT NOT NULL,
  measure_other_detail VARCHAR(80),
  active BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT inventory_unit_key_check CHECK (unit_key ~ '^[a-z0-9_]{2,40}$'),
  CONSTRAINT inventory_unit_name_check
    CHECK (length(btrim(display_name)) BETWEEN 1 AND 40),
  CONSTRAINT inventory_unit_symbol_check CHECK (length(btrim(symbol)) BETWEEN 1 AND 16),
  CONSTRAINT inventory_unit_measure_check
    CHECK (measure_type IN ('weight', 'volume', 'count', 'other')),
  CONSTRAINT inventory_unit_measure_other_check CHECK (
    (measure_type = 'other' AND length(btrim(coalesce(measure_other_detail, ''))) BETWEEN 2 AND 80)
    OR (measure_type <> 'other' AND measure_other_detail IS NULL)
  )
);

INSERT INTO inventory_units (unit_key, display_name, symbol, measure_type)
VALUES
  ('kilogram', 'kilogram', 'kg', 'weight'),
  ('gram', 'gram', 'g', 'weight'),
  ('liter', 'liter', 'L', 'volume'),
  ('milliliter', 'milliliter', 'mL', 'volume'),
  ('piece', 'piece', 'pcs', 'count'),
  ('pack', 'pack', 'pack', 'count'),
  ('box', 'box', 'box', 'count'),
  ('bottle', 'bottle', 'bottle', 'count'),
  ('can', 'can', 'can', 'count'),
  ('tablet', 'tablet', 'tab', 'count'),
  ('capsule', 'capsule', 'cap', 'count'),
  ('sachet', 'sachet', 'sachet', 'count'),
  ('roll', 'roll', 'roll', 'count'),
  ('jar', 'jar', 'jar', 'count'),
  ('tray', 'tray', 'tray', 'count');

CREATE TABLE inventory_items (
  id UUID PRIMARY KEY,
  item_code VARCHAR(16) NOT NULL UNIQUE,
  name VARCHAR(160) NOT NULL,
  category_key TEXT NOT NULL REFERENCES inventory_supply_categories (category_key)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  category_other_detail VARCHAR(100),
  unit_key TEXT NOT NULL REFERENCES inventory_units (unit_key)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  reorder_level NUMERIC(14, 3) NOT NULL DEFAULT 0,
  description VARCHAR(1000) NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  created_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT inventory_item_code_check CHECK (item_code ~ '^ITM-[0-9]{4,}$'),
  CONSTRAINT inventory_item_name_check CHECK (length(btrim(name)) BETWEEN 2 AND 160),
  CONSTRAINT inventory_item_category_other_check CHECK (
    (category_key = 'other_supplies' AND category_other_detail IS NOT NULL
      AND length(btrim(category_other_detail)) BETWEEN 2 AND 100)
    OR (category_key <> 'other_supplies' AND category_other_detail IS NULL)
  ),
  CONSTRAINT inventory_item_reorder_check CHECK (reorder_level >= 0),
  CONSTRAINT inventory_item_description_check CHECK (length(description) <= 1000),
  CONSTRAINT inventory_item_status_check CHECK (status IN ('active', 'inactive'))
);

CREATE UNIQUE INDEX inventory_items_active_name_idx
  ON inventory_items (category_key, lower(name))
  WHERE status = 'active';
CREATE INDEX inventory_items_category_status_idx
  ON inventory_items (category_key, status, name);

CREATE TABLE inventory_deliveries (
  id UUID PRIMARY KEY,
  delivery_code VARCHAR(16) NOT NULL UNIQUE,
  reference_number VARCHAR(80),
  received_on DATE NOT NULL,
  source TEXT NOT NULL,
  source_other_detail VARCHAR(100),
  supplier_name VARCHAR(160),
  received_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  checked_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  notes VARCHAR(1000) NOT NULL DEFAULT '',
  created_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT inventory_delivery_code_check CHECK (delivery_code ~ '^DEL-[0-9]{4,}$'),
  CONSTRAINT inventory_delivery_reference_check
    CHECK (reference_number IS NULL OR length(btrim(reference_number)) BETWEEN 2 AND 80),
  CONSTRAINT inventory_delivery_source_check CHECK (source IN ('purchased', 'donated', 'other')),
  CONSTRAINT inventory_delivery_source_other_check CHECK (
    (source = 'other' AND length(btrim(coalesce(source_other_detail, ''))) BETWEEN 2 AND 100)
    OR (source <> 'other' AND source_other_detail IS NULL)
  ),
  CONSTRAINT inventory_delivery_supplier_check
    CHECK (supplier_name IS NULL OR length(btrim(supplier_name)) BETWEEN 2 AND 160),
  CONSTRAINT inventory_delivery_notes_check CHECK (length(notes) <= 1000)
);

CREATE INDEX inventory_deliveries_received_idx ON inventory_deliveries (received_on DESC);

CREATE TABLE inventory_batches (
  id UUID PRIMARY KEY,
  delivery_id UUID NOT NULL REFERENCES inventory_deliveries (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  item_id UUID NOT NULL REFERENCES inventory_items (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  batch_number VARCHAR(80),
  expires_on DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT inventory_batch_number_check
    CHECK (batch_number IS NULL OR length(btrim(batch_number)) BETWEEN 2 AND 80)
);

CREATE INDEX inventory_batches_item_expiry_idx
  ON inventory_batches (item_id, expires_on, created_at);
CREATE INDEX inventory_batches_delivery_idx ON inventory_batches (delivery_id);

CREATE TABLE inventory_consumptions (
  id UUID PRIMARY KEY,
  consumption_code VARCHAR(16) NOT NULL UNIQUE,
  paper_form_number VARCHAR(80) NOT NULL UNIQUE,
  issued_on DATE NOT NULL,
  department TEXT NOT NULL,
  department_other_detail VARCHAR(100),
  requested_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  purpose VARCHAR(240) NOT NULL DEFAULT '',
  encoded_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT inventory_consumption_code_check CHECK (consumption_code ~ '^CN-[0-9]{4,}$'),
  CONSTRAINT inventory_consumption_form_check
    CHECK (length(btrim(paper_form_number)) BETWEEN 2 AND 80),
  CONSTRAINT inventory_consumption_department_check CHECK (
    department IN ('kitchen', 'nursing_station', 'housekeeping', 'laundry', 'maintenance', 'other')
  ),
  CONSTRAINT inventory_consumption_department_other_check CHECK (
    (department = 'other' AND length(btrim(coalesce(department_other_detail, ''))) BETWEEN 2 AND 100)
    OR (department <> 'other' AND department_other_detail IS NULL)
  ),
  CONSTRAINT inventory_consumption_purpose_check CHECK (length(purpose) <= 240)
);

CREATE INDEX inventory_consumptions_issued_idx
  ON inventory_consumptions (issued_on DESC, created_at DESC);

CREATE TABLE inventory_consumption_lines (
  id UUID PRIMARY KEY,
  consumption_id UUID NOT NULL REFERENCES inventory_consumptions (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  item_id UUID NOT NULL REFERENCES inventory_items (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  quantity NUMERIC(14, 3) NOT NULL,
  CONSTRAINT inventory_consumption_line_quantity_check CHECK (quantity > 0),
  UNIQUE (consumption_id, item_id)
);

CREATE TABLE inventory_goods_checks (
  id UUID PRIMARY KEY,
  batch_id UUID NOT NULL REFERENCES inventory_batches (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  checked_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  condition TEXT NOT NULL,
  physical_count NUMERIC(14, 3) NOT NULL,
  action TEXT NOT NULL,
  remarks VARCHAR(1000) NOT NULL DEFAULT '',
  encoded_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT inventory_goods_check_condition_check
    CHECK (condition IN ('good', 'near_expiry', 'expired', 'damaged')),
  CONSTRAINT inventory_goods_check_count_check CHECK (physical_count >= 0),
  CONSTRAINT inventory_goods_check_action_check
    CHECK (action IN ('no_action', 'use_first', 'dispose')),
  CONSTRAINT inventory_goods_check_remarks_check CHECK (length(remarks) <= 1000)
);

CREATE INDEX inventory_goods_checks_batch_idx
  ON inventory_goods_checks (batch_id, created_at DESC);

CREATE TABLE inventory_movements (
  id UUID PRIMARY KEY,
  batch_id UUID NOT NULL REFERENCES inventory_batches (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  movement_type TEXT NOT NULL,
  quantity_delta NUMERIC(14, 3) NOT NULL,
  source_type TEXT NOT NULL,
  source_id UUID NOT NULL,
  note VARCHAR(1000) NOT NULL DEFAULT '',
  created_by UUID NOT NULL REFERENCES staff_accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT inventory_movement_type_check
    CHECK (movement_type IN ('stock_in', 'consumption', 'disposal', 'adjustment')),
  CONSTRAINT inventory_movement_quantity_check CHECK (
    quantity_delta <> 0
    AND ((movement_type = 'stock_in' AND quantity_delta > 0)
      OR (movement_type IN ('consumption', 'disposal') AND quantity_delta < 0)
      OR movement_type = 'adjustment')
  ),
  CONSTRAINT inventory_movement_source_type_check
    CHECK (source_type IN ('delivery', 'consumption_line', 'goods_check')),
  CONSTRAINT inventory_movement_note_check CHECK (length(note) <= 1000)
);

CREATE INDEX inventory_movements_batch_idx ON inventory_movements (batch_id, created_at);
CREATE INDEX inventory_movements_source_idx ON inventory_movements (source_type, source_id);
