"use client";

import { useState, useRef, useEffect, useMemo } from "react";
import { DayPicker, getDefaultClassNames } from "react-day-picker";
import { format, isSaturday, isFriday, previousSaturday, nextFriday } from "date-fns";
import { WEEK_STARTS_ON } from "@/lib/constants";
import { Calendar, ChevronLeft, ChevronRight, X } from "lucide-react";
import "react-day-picker/style.css";

interface WeekDatePickerProps {
    name: string;
    value?: string;
    defaultValue?: string;
    onChange?: (date: string) => void;
    required?: boolean;
    /** Allow clearing the selected date back to empty (e.g. "ongoing" end date) */
    clearable?: boolean;
    /** Align calendar popover left (default) or right (prevents overflow in right columns) */
    align?: "left" | "right";
    /** 'start' aligns to Saturday, 'end' aligns to Friday */
    weekAlign: "start" | "end";
    label?: string;
    placeholder?: string;
    disabled?: boolean;
}

/**
 * Get the nearest Saturday (for week start) or Friday (for week end)
 */
function alignToWeekBoundary(date: Date, align: "start" | "end"): Date {
    if (align === "start") {
        // Align to Saturday (start of week)
        if (isSaturday(date)) return date;
        return previousSaturday(date);
    } else {
        // Align to Friday (end of week)
        if (isFriday(date)) return date;
        return nextFriday(date);
    }
}

function parseDate(dateStr: string | undefined): Date | undefined {
    if (!dateStr) return undefined;
    // Parse yyyy-MM-dd as a LOCAL calendar date. new Date("yyyy-MM-dd") gives
    // UTC midnight, which format() then renders as the previous day in any
    // browser west of UTC — every open-and-save would shift the date back.
    const dayOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
    if (dayOnly) {
        return new Date(Number(dayOnly[1]), Number(dayOnly[2]) - 1, Number(dayOnly[3]));
    }
    const parsed = new Date(dateStr);
    return isNaN(parsed.getTime()) ? undefined : parsed;
}

export function WeekDatePicker({
    name,
    value,
    defaultValue,
    onChange,
    required,
    clearable,
    align = "left",
    weekAlign,
    label,
    placeholder,
    disabled,
}: WeekDatePickerProps) {
    const [isOpen, setIsOpen] = useState(false);
    const defaultClassNames = useMemo(() => getDefaultClassNames(), []);
    
    // Compute the effective date from props
    const isControlled = value !== undefined;
    const controlledDate = useMemo(() => parseDate(value), [value]);
    const initialDate = useMemo(() => parseDate(defaultValue), [defaultValue]);
    
    const [internalDate, setInternalDate] = useState<Date | undefined>(initialDate);
    
    // Distinguish controlled vs uncontrolled so value="" truly clears
    const selectedDate = isControlled ? controlledDate : internalDate;
    
    const containerRef = useRef<HTMLDivElement>(null);

    // Close on outside click
    useEffect(() => {
        function handleClickOutside(event: MouseEvent) {
            if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
                setIsOpen(false);
            }
        }
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, []);

    const handleSelect = (date: Date | undefined) => {
        if (!date) return;
        
        // Align to week boundary
        const aligned = alignToWeekBoundary(date, weekAlign);
        setInternalDate(aligned);
        setIsOpen(false);
        
        if (onChange) {
            onChange(format(aligned, "yyyy-MM-dd"));
        }
    };

    const handleClear = (e: React.MouseEvent) => {
        e.stopPropagation();
        if (disabled) return;
        setInternalDate(undefined);
        setIsOpen(false);
        if (onChange) {
            onChange("");
        }
    };

    // Determine which days to highlight (Saturdays for start, Fridays for end)
    const isValidDay = (date: Date) => {
        if (weekAlign === "start") {
            return isSaturday(date);
        }
        return isFriday(date);
    };

    const formattedValue = selectedDate ? format(selectedDate, "yyyy-MM-dd") : "";
    const displayValue = selectedDate 
        ? `${format(selectedDate, "EEE, d MMM yyyy")}`
        : "";

    return (
        <div ref={containerRef} className="relative">
            {label && (
                <label className="block text-sm font-medium text-slate-300 mb-1">
                    {label} {required && "*"}
                </label>
            )}
            
            {/* Hidden input for form submission */}
            <input type="hidden" name={name} value={formattedValue} />
            
            {/* Display button + optional clear */}
            <div className="relative flex items-center">
                <button
                    type="button"
                    onClick={() => !disabled && setIsOpen(!isOpen)}
                    disabled={disabled}
                    className={`w-full flex items-center gap-2 px-3 py-2 ${clearable && selectedDate ? "pr-8" : ""} bg-slate-700 border border-slate-600 rounded-lg text-left transition-colors ${
                        disabled
                            ? "opacity-50 cursor-not-allowed"
                            : "hover:border-slate-500 focus:ring-2 focus:ring-emerald-500 focus:border-transparent"
                    }`}
                >
                    <Calendar className="w-4 h-4 text-slate-400 shrink-0" />
                    <span className={`truncate ${displayValue ? "text-white" : "text-slate-400"}`}>
                        {displayValue || placeholder || `Select ${weekAlign === "start" ? "Saturday" : "Friday"}`}
                    </span>
                </button>
                {clearable && selectedDate && !disabled && (
                    <button
                        type="button"
                        onClick={handleClear}
                        aria-label={`Clear ${label ?? "date"}`}
                        title="Clear date (set ongoing)"
                        className="absolute right-2 p-1 rounded hover:bg-slate-600 text-slate-400 hover:text-white transition-colors"
                    >
                        <X className="w-3.5 h-3.5" />
                    </button>
                )}
            </div>

            {/* Calendar dropdown */}
            {isOpen && (
                <div
                    className={`absolute z-50 mt-2 p-3 bg-slate-800 border border-slate-700 rounded-xl shadow-xl ${
                        align === "right" ? "right-0" : "left-0"
                    }`}
                >
                    <div className="text-xs text-slate-400 mb-2 text-center">
                        {weekAlign === "start" 
                            ? "Select a Saturday (week start)" 
                            : "Select a Friday (week end)"}
                    </div>
                    <DayPicker
                        mode="single"
                        selected={selectedDate}
                        onSelect={handleSelect}
                        defaultMonth={selectedDate}
                        weekStartsOn={WEEK_STARTS_ON}
                        showOutsideDays
                        modifiers={{
                            validDay: isValidDay,
                            selected: (date) => selectedDate ? date.toDateString() === selectedDate.toDateString() : false,
                        }}
                        modifiersStyles={{
                            validDay: {
                                backgroundColor: "rgba(16, 185, 129, 0.2)",
                                borderRadius: "6px",
                            },
                            selected: {
                                backgroundColor: "#10b981",
                                color: "white",
                                fontWeight: "600",
                                borderRadius: "6px",
                                boxShadow: "0 0 0 2px #10b981",
                            },
                        }}
                        styles={{
                            root: {
                                "--rdp-accent-color": "#10b981",
                                "--rdp-background-color": "#334155",
                            } as React.CSSProperties,
                        }}
                        classNames={{
                            ...defaultClassNames,
                            root: `${defaultClassNames.root} rdp-dark`,
                            month_caption: `${defaultClassNames.month_caption} text-white font-medium mb-2`,
                            weekday: `${defaultClassNames.weekday} text-slate-400 text-xs`,
                            day: `${defaultClassNames.day} text-white hover:bg-slate-700 rounded-lg transition-colors`,
                            selected: `${defaultClassNames.selected} bg-emerald-600 text-white hover:bg-emerald-500`,
                            today: `${defaultClassNames.today} ring-1 ring-emerald-400`,
                            outside: `${defaultClassNames.outside} text-slate-600`,
                            disabled: `${defaultClassNames.disabled} text-slate-700`,
                            chevron: `${defaultClassNames.chevron} text-slate-400`,
                        }}
                        components={{
                            Chevron: ({ orientation }) => (
                                orientation === "left" 
                                    ? <ChevronLeft className="w-4 h-4" />
                                    : <ChevronRight className="w-4 h-4" />
                            ),
                        }}
                    />
                </div>
            )}
        </div>
    );
}
