import { CircleAlert } from "lucide-react-native";
import { Text, View } from "react-native";

import type { CorrectionIssue } from "@/offline/vouchers/saleOrderCorrectionIssues.service";

type Props = {
  issues: CorrectionIssue[];
  verifiedAt?: string;
  stale?: boolean;
  checking?: boolean;
  note?: string;
};

export function SaleOrderIssuesCard({ issues, verifiedAt, stale, checking, note }: Props) {
  const verified = verifiedAt && !Number.isNaN(Date.parse(verifiedAt))
    ? new Date(verifiedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })
    : null;
  return (
    <View className="mb-4 rounded-[20px] border border-[#E3EAF2] bg-white p-4 shadow-sm"
      accessibilityLabel={`Issues to fix, ${issues.length} known ${issues.length === 1 ? "issue" : "issues"}`}>
      <View className="flex-row items-center gap-2.5">
        <View className="h-8 w-8 items-center justify-center rounded-xl bg-amber-50">
          <CircleAlert color="#b45309" size={18} />
        </View>
        <Text className="flex-1 text-[15px] font-extrabold text-[#17203a]">Issues to fix</Text>
        <Text className="rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800">
          {issues.length} known
        </Text>
      </View>
      {checking ? <Text className="mt-2 text-[12px] text-slate-500">Checking saved selections...</Text> : null}
      {issues.length === 0 && !checking ? (
        <Text className="mt-3 text-[12px] leading-5 text-slate-600">
          {stale ? "Current selections could not be checked. Try again when connected." :
            "No unavailable selections were found in the last check. Submission may still need other corrections."}
        </Text>
      ) : null}
      {issues.map((issue, index) => (
        <View key={issue.key} className={`py-3 ${index > 0 ? "border-t border-slate-100" : "mt-2"}`}>
          <Text className="text-[13px] font-bold text-slate-900">{issue.title}</Text>
          <Text className="mt-1 text-[12px] leading-5 text-slate-600">{issue.instruction}</Text>
        </View>
      ))}
      {stale ? <Text className="mt-2 text-[11px] leading-4 text-amber-800">These issues may have changed. Reconnect to check again.</Text> : null}
      {note ? <Text className="mt-2 text-[11px] leading-4 text-slate-500">{note}</Text> : null}
      {verified ? <Text className="mt-2 text-[10px] text-slate-400">Last checked {verified}</Text> : null}
    </View>
  );
}
