-- Database of an app with the modules task and shop, created with version 3.0.0
CREATE SCHEMA shop;
CREATE SCHEMA task;
CREATE TYPE task.mood AS ENUM (
    'good',
    'bad'
);
CREATE FUNCTION task.touch() RETURNS trigger
    LANGUAGE plpgsql
    AS $$ BEGIN NEW.x := NEW.x || '!'; RETURN NEW; END $$;
CREATE TABLE shop.config (
    c_key text NOT NULL,
    c_value text
);
CREATE TABLE shop.member (
    e_id text NOT NULL,
    name text NOT NULL
);
CREATE TABLE task.board (
    e_id text NOT NULL,
    name text NOT NULL,
    created timestamp without time zone NOT NULL,
    active boolean NOT NULL
);
CREATE TABLE task.card (
    e_id text NOT NULL,
    board text NOT NULL,
    num bigint NOT NULL,
    note json
);
CREATE TABLE task.config (
    c_key text NOT NULL,
    c_value text
);
CREATE TABLE task.log (
    id integer NOT NULL,
    x text,
    mood task.mood DEFAULT 'good'::task.mood
);
CREATE SEQUENCE task.log_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
ALTER SEQUENCE task.log_id_seq OWNED BY task.log.id;
CREATE VIEW task.names AS
 SELECT name
   FROM task.board
  WHERE (name <> 'names'::text);
CREATE VIEW task.upper_names AS
 SELECT upper(name) AS name
   FROM task.names;
ALTER TABLE ONLY task.log ALTER COLUMN id SET DEFAULT nextval('task.log_id_seq'::regclass);
INSERT INTO shop.config VALUES ('dbversion', '1');
INSERT INTO shop.member VALUES ('m1', 'ann');
INSERT INTO task.board VALUES ('b1', 'first', '2026-07-01 12:00:00', true);
INSERT INTO task.card VALUES ('c1', 'b1', 5, 'null');
INSERT INTO task.config VALUES ('dbversion', '1');
INSERT INTO task.config VALUES ('own', 'yes');
INSERT INTO task.log VALUES (1, 'a', 'good');
INSERT INTO task.log VALUES (2, 'b', 'good');
ALTER TABLE ONLY shop.config
    ADD CONSTRAINT config_pkey PRIMARY KEY (c_key);
ALTER TABLE ONLY shop.member
    ADD CONSTRAINT member_name_key UNIQUE (name);
ALTER TABLE ONLY shop.member
    ADD CONSTRAINT member_pkey PRIMARY KEY (e_id);
ALTER TABLE ONLY task.board
    ADD CONSTRAINT board_name_key UNIQUE (name);
ALTER TABLE ONLY task.board
    ADD CONSTRAINT board_pkey PRIMARY KEY (e_id);
ALTER TABLE ONLY task.card
    ADD CONSTRAINT card_pkey PRIMARY KEY (e_id);
ALTER TABLE ONLY task.config
    ADD CONSTRAINT config_pkey PRIMARY KEY (c_key);
ALTER TABLE ONLY task.log
    ADD CONSTRAINT log_pkey PRIMARY KEY (id);
CREATE INDEX by_num ON task.card USING btree (num);
CREATE TRIGGER touch BEFORE INSERT ON task.log FOR EACH ROW EXECUTE FUNCTION task.touch();
ALTER TABLE ONLY task.card
    ADD CONSTRAINT card_board_fkey FOREIGN KEY (board) REFERENCES task.board(e_id);
SELECT pg_catalog.setval('task.log_id_seq', 2, true);
