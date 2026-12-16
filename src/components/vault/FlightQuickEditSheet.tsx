import React, { useEffect, useState } from 'react';
import { ExternalLink, Plane, Radio } from 'lucide-react';
import type { VaultFlight } from '../../types/trip';
import { buildFlightStatusUrls } from '../../lib/ios';
import { BottomSheet } from '../ui/BottomSheet';

export interface FlightQuickEditPatch {
  gate?: string;
  seat?: string;
  boardingTime?: string;
  terminal?: string;
  checkInCounter?: string;
  baggageClaim?: string;
  arrivalTerminal?: string;
}

interface FlightQuickEditSheetProps {
  open: boolean;
  flight: VaultFlight | null;
  onClose: () => void;
  onSave: (flightId: string, patch: FlightQuickEditPatch) => void;
}

const INPUT_CLS =
  'w-full min-h-[44px] px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/[0.08] dark:border-white/[0.12] text-base text-[#14181F] dark:text-[#F3F4F6] placeholder:text-[#5B6472]/60 dark:placeholder:text-[#9CA3AF]/60 focus:outline-none focus:ring-2 focus:ring-[var(--accent)]';

const LABEL_CLS = 'block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1';

function normalizeOptional(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export const FlightQuickEditSheet: React.FC<FlightQuickEditSheetProps> = ({
  open,
  flight,
  onClose,
  onSave,
}) => {
  const [gate, setGate] = useState('');
  const [seat, setSeat] = useState('');
  const [boardingTime, setBoardingTime] = useState('');
  const [terminal, setTerminal] = useState('');
  const [checkInCounter, setCheckInCounter] = useState('');
  const [baggageClaim, setBaggageClaim] = useState('');
  const [arrivalTerminal, setArrivalTerminal] = useState('');

  useEffect(() => {
    if (!open || !flight) return;
    setGate(flight.gate ?? '');
    setSeat(flight.seat ?? '');
    setBoardingTime(flight.boardingTime ?? '');
    setTerminal(flight.terminal ?? '');
    setCheckInCounter(flight.checkInCounter ?? '');
    setBaggageClaim(flight.baggageClaim ?? '');
    setArrivalTerminal(flight.arrivalTerminal ?? '');
  }, [open, flight]);

  if (!flight) return null;

  const statusUrls = buildFlightStatusUrls(flight.flightNumber);
  const summarySubtitle = `${flight.flightNumber} · ${flight.fromAirport} → ${flight.toAirport} · ${flight.date} ${flight.departTime}`;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(flight.id, {
      gate: normalizeOptional(gate),
      seat: normalizeOptional(seat),
      boardingTime: normalizeOptional(boardingTime),
      terminal: normalizeOptional(terminal),
      checkInCounter: normalizeOptional(checkInCounter),
      baggageClaim: normalizeOptional(baggageClaim),
      arrivalTerminal: normalizeOptional(arrivalTerminal),
    });
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="登机牌现场信息"
      subtitle={summarySubtitle}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Read-only Flight Summary Pill */}
        <div className="px-3.5 py-2.5 rounded-2xl bg-[var(--accent-soft)] border border-[var(--accent)]/20 flex items-center gap-2.5">
          <Plane className="w-4 h-4 shrink-0 text-[var(--accent-text)]" />
          <p className="text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6] tabular-nums truncate">
            {summarySubtitle}
          </p>
        </div>

        {/* 2-Column Compact Airport Quick-Fill Grid */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="flt-edit-gate" className={LABEL_CLS}>
              登机口 Gate
            </label>
            <input
              id="flt-edit-gate"
              type="text"
              value={gate}
              onChange={(e) => setGate(e.target.value)}
              placeholder="如 B12"
              className={INPUT_CLS}
            />
          </div>
          <div>
            <label htmlFor="flt-edit-seat" className={LABEL_CLS}>
              座位 Seat
            </label>
            <input
              id="flt-edit-seat"
              type="text"
              value={seat}
              onChange={(e) => setSeat(e.target.value)}
              placeholder="如 14A / 14B"
              className={INPUT_CLS}
            />
          </div>

          <div>
            <label htmlFor="flt-edit-boarding-time" className={LABEL_CLS}>
              登机时间
            </label>
            <input
              id="flt-edit-boarding-time"
              type="text"
              value={boardingTime}
              onChange={(e) => setBoardingTime(e.target.value)}
              placeholder="如 10:25"
              className={INPUT_CLS}
            />
          </div>
          <div>
            <label htmlFor="flt-edit-terminal" className={LABEL_CLS}>
              出发航站楼
            </label>
            <input
              id="flt-edit-terminal"
              type="text"
              value={terminal}
              onChange={(e) => setTerminal(e.target.value)}
              placeholder="如 T1 / Terminal B"
              className={INPUT_CLS}
            />
          </div>

          <div>
            <label htmlFor="flt-edit-checkin" className={LABEL_CLS}>
              值机柜台
            </label>
            <input
              id="flt-edit-checkin"
              type="text"
              value={checkInCounter}
              onChange={(e) => setCheckInCounter(e.target.value)}
              placeholder="如 D区 / 12号"
              className={INPUT_CLS}
            />
          </div>
          <div>
            <label htmlFor="flt-edit-baggage" className={LABEL_CLS}>
              行李转盘
            </label>
            <input
              id="flt-edit-baggage"
              type="text"
              value={baggageClaim}
              onChange={(e) => setBaggageClaim(e.target.value)}
              placeholder="如 4号转盘"
              className={INPUT_CLS}
            />
          </div>

          <div className="col-span-2">
            <label htmlFor="flt-edit-arrival-terminal" className={LABEL_CLS}>
              到达航站楼（可选）
            </label>
            <input
              id="flt-edit-arrival-terminal"
              type="text"
              value={arrivalTerminal}
              onChange={(e) => setArrivalTerminal(e.target.value)}
              placeholder="如 T4"
              className={INPUT_CLS}
            />
          </div>
        </div>

        {/* External Live Flight Status Links */}
        {statusUrls && (
          <div className="pt-1 space-y-1.5">
            <p className="text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF]">
              实时航班动态（外部网页查询）
            </p>
            <div className="grid grid-cols-2 gap-2">
              <a
                href={statusUrls.googleUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-3 rounded-xl bg-black/[0.045] dark:bg-white/[0.08] border border-black/[0.06] dark:border-white/[0.1] text-xs font-semibold text-[#14181F] dark:text-[#E5E7EB] flex items-center justify-center gap-1.5 active:opacity-80"
              >
                <Radio className="w-3.5 h-3.5 shrink-0 text-[var(--accent-text)]" />
                Google 实时航班动态
              </a>
              <a
                href={statusUrls.flightAwareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-3 rounded-xl bg-black/[0.045] dark:bg-white/[0.08] border border-black/[0.06] dark:border-white/[0.1] text-xs font-semibold text-[#14181F] dark:text-[#E5E7EB] flex items-center justify-center gap-1.5 active:opacity-80"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0 text-[var(--accent-text)]" />
                FlightAware 追踪
              </a>
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex items-center gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl bg-black/[0.05] dark:bg-white/[0.08] text-sm font-semibold text-[#14181F] dark:text-[#E5E7EB]"
          >
            取消
          </button>
          <button
            type="submit"
            id="flt-edit-save-btn"
            className="flex-1 min-h-[44px] px-4 rounded-xl bg-[var(--accent-btn)] text-white text-sm font-semibold active:opacity-90"
          >
            保存登机信息
          </button>
        </div>
      </form>
    </BottomSheet>
  );
};
