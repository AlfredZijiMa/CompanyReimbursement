-- Employee IDs are external identifiers, never replacements for users.id.
ALTER TABLE users ADD COLUMN employee_id INTEGER;
ALTER TABLE users ADD COLUMN supervisor_id INTEGER REFERENCES users(id);
ALTER TABLE users ADD COLUMN co_supervisor_id INTEGER REFERENCES users(id);
CREATE UNIQUE INDEX users_employee_id ON users(employee_id) WHERE employee_id IS NOT NULL;
