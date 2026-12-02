-- 0011: new role value. Kept alone because a new enum value cannot be used in the same transaction.
alter type member_role add value if not exists 'MANAGER';
