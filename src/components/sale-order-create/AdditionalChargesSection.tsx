import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { Check, ChevronRight, ReceiptText, Trash2, X } from "lucide-react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-aware-scroll-view";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAdditionalChargeListQuery, useOfflineSaleOrderAdditionalCharges } from "@/hooks/queries/additionalChargeQueries";
import { UnavailableBadge } from "@/components/vouchers/UnavailableBadge";
import type {
  AdditionalChargeAction,
  AdditionalChargeMaster,
  SaleOrderAdditionalCharge,
  SaleOrderAdditionalChargeTotals,
} from "@/types/saleOrder";
import type { SaleTaxType } from "@/types/voucher";
import {
  calculateAdditionalCharge,
  chargeMatchesMaster,
  createAdditionalCharge,
} from "@/utils/additionalCharge";
import { calculateSaleOrderChargePreview } from "@/utils/saleOrderFinancial";

type AdditionalChargesSectionProps = {
  companyId: string;
  offlineUserId?: string;
  onlineEnabled?: boolean;
  hasItems: boolean;
  taxType: SaleTaxType;
  selectedCharges: SaleOrderAdditionalCharge[];
  totals: SaleOrderAdditionalChargeTotals;
  disabled?: boolean;
  useSaleOrderCalculation?: boolean;
  showUnavailableSelected?: boolean;
  unavailableSelectedCount?: number;
  onSave: (charges: SaleOrderAdditionalCharge[]) => void;
};

const chargeActions: AdditionalChargeAction[] = ["add", "subtract"];

function formatMoney(value: number): string {
  return value.toFixed(2);
}

function getChargeTaxRate(
  master: AdditionalChargeMaster,
  selectedCharge: SaleOrderAdditionalCharge | undefined,
): number {
  // An existing charge keeps its saved rate even if the master changes later.
  return Number(selectedCharge?.igst ?? master.igst) || 0;
}

function normalizeChargeName(value: string): string {
  return value.trim().toLowerCase();
}

function findSelectedCharge(
  charges: SaleOrderAdditionalCharge[],
  master: AdditionalChargeMaster,
): SaleOrderAdditionalCharge | undefined {
  const matchingMasterId = charges.find(
    (charge) => charge.additionalChargeId === master._id,
  );
  if (matchingMasterId) return matchingMasterId;

  // New selections before this field existed used the master ID as their local
  // row ID. Retain that fallback for active legacy drafts.
  const matchingId = charges.find((charge) => charge._id === master._id);
  if (matchingId) return matchingId;

  // Saved sale-order charges contain a generated row ID, not their master ID.
  // The saved snapshot name is therefore the only available legacy match.
  const masterName = normalizeChargeName(master.name);
  return charges.find(
    (charge) => normalizeChargeName(charge.option) === masterName,
  );
}

export function AdditionalChargesSection({
  companyId,
  offlineUserId,
  onlineEnabled = true,
  hasItems,
  taxType,
  selectedCharges, //Contains the charges currently saved in the voucher draft.
  totals, // Contains the already-calculated additional-charge totals.
  //{
  //   totalAdditionalCharge: 118,
  //   totalAdditionalChargeTax: 18
  // }
  disabled = false,
  useSaleOrderCalculation = false,
  showUnavailableSelected = false,
  unavailableSelectedCount = 0,
  onSave,
}: AdditionalChargesSectionProps) {
  const insets = useSafeAreaInsets();
  const [isOpen, setIsOpen] = useState(false);
  const [draftCharges, setDraftCharges] =
    useState<SaleOrderAdditionalCharge[]>(selectedCharges);
  const onlineCharges = useAdditionalChargeListQuery(
    companyId,
    isOpen && hasItems && onlineEnabled && !offlineUserId,
  );
  const offlineCharges = useOfflineSaleOrderAdditionalCharges(offlineUserId ?? "", companyId, isOpen && hasItems && Boolean(offlineUserId));
  const chargesQuery = offlineUserId ? offlineCharges : onlineCharges;
  const availableMasters = useMemo(
    () => chargesQuery.data ?? [],
    [chargesQuery.data],
  );
  const unavailableDraftCharges = useMemo(
    () => showUnavailableSelected
      ? draftCharges.filter((charge) =>
          !availableMasters.some((master) => chargeMatchesMaster(charge, master)),
        )
      : [],
    [availableMasters, draftCharges, showUnavailableSelected],
  );

  useEffect(() => {
    setIsOpen(false);
    setDraftCharges([]);
  }, [companyId, offlineUserId]);

  const previewText = useMemo(
    () =>
      selectedCharges
        .slice(0, 2)
        .map((charge) => `${charge.option} ${formatMoney(charge.finalValue)}`)
        .join(" · "),
    [selectedCharges],
  );

  const draftTotal = useMemo(
    () => draftCharges.reduce((total, charge) => total + charge.finalValue, 0),
    [draftCharges],
  );

  const openSheet = () => {
    if (!hasItems || disabled) return;
    setDraftCharges(selectedCharges.map((charge) => ({ ...charge })));
    setIsOpen(true);
  };

  const closeSheet = () => {
    setIsOpen(false);
  };

  const toggleCharge = (master: AdditionalChargeMaster) => {
    if (offlineUserId && !offlineCharges.data?.some((charge) => charge._id === master._id)) return;
    setDraftCharges((current) => {
      const selectedCharge = findSelectedCharge(current, master);
      //When the charge is already selected
      // It removes the charge:
      if (selectedCharge) {
        return current.filter(
          (charge) => charge._id !== selectedCharge._id,
        );
      }
      return [...current, createAdditionalCharge(master, taxType)];
    });
  };

  const updateCharge = (
    chargeId: string,
    changes: { value?: string; action?: AdditionalChargeAction },
  ) => {
    // Sale uses its existing calculation; Sale Order previews follow the backend.
    const calculateCharge = useSaleOrderCalculation
      ? calculateSaleOrderChargePreview
      : calculateAdditionalCharge;
    setDraftCharges((current) =>
      current.map((charge) =>
        charge._id === chargeId
          ? calculateCharge(
              {
                ...charge,
                ...changes,
              },
              taxType,
            )
          : charge,
      ),
    );
  };

  const saveCharges = () => {
    if (offlineUserId && !offlineCharges.data) return;
    // A checked master without an entered amount is not a valid saved charge.
    // Explicit values such as "0" remain valid because they are not blank.
    const chargesWithAmounts = draftCharges.filter((charge) =>
      charge.value.trim() !== "" && (!offlineUserId || offlineCharges.data?.some((master) =>
        Boolean(findSelectedCharge([charge], master)))),
    );
    onSave(chargesWithAmounts);
    setIsOpen(false);
  };

  return (
    <>
      <View className={`rounded-3xl bg-white px-5 py-4 shadow-sm ${unavailableSelectedCount > 0 ? "border border-slate-100" : ""}`}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open additional charges"
          accessibilityState={{ disabled: !hasItems || disabled }}
          disabled={!hasItems || disabled}
          onPress={openSheet}
          className={`min-h-12 flex-row items-center ${hasItems && !disabled ? "" : "opacity-50"}`}
        >
          <View className="h-10 w-10 items-center justify-center rounded-2xl bg-emerald-50">
            <ReceiptText color="#047857" size={19} strokeWidth={2.2} />
          </View>
          <View className="ml-3 flex-1 pr-2">
            <View className="flex-row items-center">
              <Text className="text-[14px] font-bold text-slate-800">Additional charges</Text>
              {unavailableSelectedCount > 0 ? <UnavailableBadge /> : null}
            </View>
            <Text numberOfLines={1} className="mt-0.5 text-[11px] text-slate-500">
              {selectedCharges.length > 0
                ? `${selectedCharges.length} charge${selectedCharges.length === 1 ? "" : "s"} · ${previewText}`
                : hasItems
                  ? "Optional · Add charges or deductions"
                  : "Add products first"}
            </Text>
          </View>
          {selectedCharges.length > 0 ? (
            <Text className="mr-2 text-[12px] font-bold text-[#134074]">
              {formatMoney(totals.totalAdditionalCharge)}
            </Text>
          ) : null}
          <ChevronRight color="#94a3b8" size={18} strokeWidth={2.2} />
        </Pressable>
      </View>

      <Modal
        visible={isOpen && (Boolean(offlineUserId) || onlineEnabled)}
        transparent
        animationType="slide"
        onRequestClose={closeSheet}
      >
        <View className="flex-1 justify-end bg-black/40">
          <View
            className="h-[90%] rounded-t-[28px] bg-slate-50 pt-5"
            style={{ paddingBottom: insets.bottom + 12 }}
          >
            <View className="flex-row items-start justify-between px-5 pb-4">
              <View className="flex-1 pr-4">
                <Text className="text-[18px] font-extrabold text-slate-900">
                  Additional charges
                </Text>
                <Text className="mt-1 text-[12px] text-slate-500">
                  Select charges, enter amounts and choose add or subtract.
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close additional charges"
                onPress={closeSheet}
                className="h-9 w-9 items-center justify-center rounded-full bg-slate-200"
              >
                <X color="#475569" size={19} strokeWidth={2.2} />
              </Pressable>
            </View>

            <KeyboardAwareScrollView
              enableOnAndroid
              extraScrollHeight={100}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              style={{ flex: 1 }}
              contentContainerStyle={{
                paddingHorizontal: 20,
                paddingBottom: 20,
              }}
            >
              {chargesQuery.isLoading ? (
                <View className="items-center py-16">
                  <ActivityIndicator color="#134074" />
                  <Text className="mt-3 text-[12px] text-slate-500">
                    Loading additional charges...
                  </Text>
                </View>
              ) : chargesQuery.isError ? (
                <View className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-4">
                  <Text className="text-[12px] text-rose-700">
                    Additional charges could not be loaded.
                  </Text>
                  <Pressable
                    onPress={() => void chargesQuery.refetch()}
                    className="mt-3"
                  >
                    <Text className="text-[12px] font-bold text-rose-700">
                      Retry
                    </Text>
                  </Pressable>
                </View>
              ) : (
                <>
                  {unavailableDraftCharges.map((charge) => (
                    <View
                      key={`unavailable-${charge._id}`}
                      className="mb-3 rounded-2xl border border-slate-100 bg-white p-4"
                    >
                      <View className="flex-row items-start">
                        <View className="flex-1 pr-3">
                          <View className="flex-row items-center">
                            <Text numberOfLines={1} className="shrink text-[14px] font-extrabold text-slate-900">
                              {charge.option || "Additional Charge"}
                            </Text>
                            <UnavailableBadge />
                          </View>
                          <Text className="mt-2 text-[12px] text-slate-600">
                            Saved impact: {formatMoney(charge.finalValue)}
                          </Text>
                        </View>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Remove unavailable charge ${charge.option}`}
                          onPress={() => setDraftCharges((current) =>
                            current.filter((item) => item._id !== charge._id))}
                          className="h-9 w-9 items-center justify-center rounded-full bg-slate-100"
                        >
                          <Trash2 color="#64748b" size={17} strokeWidth={2.2} />
                        </Pressable>
                      </View>
                    </View>
                  ))}

                  {availableMasters.length === 0 && unavailableDraftCharges.length === 0 ? (
                    <View className="rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-6">
                      <Text className="text-center text-[12px] text-slate-500">
                        No additional charges are available for this company.
                      </Text>
                    </View>
                  ) : null}

                  {availableMasters.map((master) => {
                  const selected = findSelectedCharge(
                    draftCharges,
                    master,
                  );

                  return (
                    <View
                      key={master._id}
                      className="mb-3 rounded-2xl border border-slate-200 bg-white p-4"
                    >
                      <Pressable
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: Boolean(selected) }}
                        onPress={() => toggleCharge(master)}
                        className="flex-row items-start"
                      >
                        <View className="flex-1 pr-3">
                          <Text className="text-[14px] font-extrabold text-slate-900">
                            {master.name || "Additional Charge"}
                          </Text>
                          <Text className="mt-1 text-[11px] leading-4 text-slate-500">
                            Tax: {formatMoney(getChargeTaxRate(master, selected))}%
                          </Text>
                        </View>
                        <View
                          className={`h-6 w-6 items-center justify-center rounded-full ${
                            selected ? "bg-[#134074]" : "bg-slate-200"
                          }`}
                        >
                          {selected ? (
                            <Check color="#ffffff" size={14} strokeWidth={3} />
                          ) : null}
                        </View>
                      </Pressable>

                      {selected ? (
                        <View className="mt-4 border-t border-slate-100 pt-4">
                          <Text className="mb-2 text-[11px] font-bold text-slate-600">
                            Amount
                          </Text>
                          <TextInput
                            value={selected.value}
                            onChangeText={(value) =>
                              updateCharge(selected._id, { value })
                            }
                            keyboardType="decimal-pad"
                            placeholder="0"
                            placeholderTextColor="#94a3b8"
                            className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-[14px] text-slate-900"
                          />

                          <Text className="mb-2 mt-4 text-[11px] font-bold text-slate-600">
                            Action
                          </Text>
                          <View className="flex-row gap-3">
                            {chargeActions.map((action) => (
                              <Pressable
                                key={action}
                                onPress={() =>
                                  updateCharge(selected._id, { action })
                                }
                                className={`flex-1 rounded-xl border px-3 py-3 ${
                                  selected.action === action
                                    ? "border-[#134074] bg-[#134074]/[0.08]"
                                    : "border-slate-200 bg-white"
                                }`}
                              >
                                <Text className="text-center text-[12px] font-bold capitalize text-slate-700">
                                  {action}
                                </Text>
                              </Pressable>
                            ))}
                          </View>

                          <View className="mt-4 rounded-xl bg-slate-50 px-3 py-3">
                            <Text className="text-[11px] text-slate-600">
                              Tax: {formatMoney(selected.taxAmount)}
                            </Text>
                            <Text className="mt-1 text-[12px] font-extrabold text-slate-900">
                              Final impact: {formatMoney(selected.finalValue)}
                            </Text>
                          </View>
                        </View>
                      ) : null}
                    </View>
                  );
                  })}
                </>
              )}
            </KeyboardAwareScrollView>

            <View className="border-t border-slate-200 bg-white px-5 pt-4">
              <View className="mb-3 flex-row items-center justify-between rounded-xl bg-[#134074]/[0.08] px-4 py-3">
                <Text className="text-[12px] text-slate-600">
                  Net charge impact
                </Text>
                <Text className="text-[14px] font-extrabold text-slate-900">
                  {formatMoney(draftTotal)}
                </Text>
              </View>
              <View className="flex-row gap-3">
                <Pressable
                  onPress={closeSheet}
                  className="flex-1 items-center rounded-xl border border-slate-300 py-3.5"
                >
                  <Text className="text-[13px] font-bold text-slate-700">
                    Cancel
                  </Text>
                </Pressable>
                <Pressable
                  onPress={saveCharges}
                  className="flex-1 items-center rounded-xl bg-[#134074] py-3.5"
                >
                  <Text className="text-[13px] font-bold text-white">
                    Save charges
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}
