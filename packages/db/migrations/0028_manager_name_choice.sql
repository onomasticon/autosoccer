-- manager-name/1: the name a manager model chose for itself (founding/manager-name.ts). Null while the
-- manager still goes by its model id (a founder before it has been asked, or just after a handover).
alter table manager_agents add column name_choice jsonb;
