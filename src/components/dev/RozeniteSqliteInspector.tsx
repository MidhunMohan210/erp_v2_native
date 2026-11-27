import { useMemo } from "react";
import { createSqliteAdapter, useRozeniteSqlitePlugin } from "@rozenite/sqlite-plugin";

import { inspectOfflineDatabase } from "@/config/rozeniteSqliteQueries";
import { useAppSelector } from "@/store/hooks";

function AuthenticatedSqliteInspector({ userId }: { userId: string }) {
  const adapters = useMemo(() => [createSqliteAdapter({
    adapterName: "Authenticated SQLCipher",
    database: {
      name: "Offline database",
      executeStatements: (statements) => inspectOfflineDatabase(userId, statements),
    },
  })], [userId]);

  useRozeniteSqlitePlugin({ adapters });
  return null;
}

export function RozeniteSqliteInspector() {
  const userId = useAppSelector((state) => state.auth.user?._id);
  return userId ? <AuthenticatedSqliteInspector key={userId} userId={userId} /> : null;
}
