import Link from "next/link";
import { Tag } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ExpenseCategory } from "@/lib/db/schema";
import { expenseIconMap, getColorClasses } from "@/lib/expense-ui";
import { formatMoney } from "@/lib/utils";

function CategoryIcon({ iconName, className }: { iconName: string; className: string }) {
    const Icon: LucideIcon = expenseIconMap[iconName] || Tag;
    return <Icon className={className} />;
}

interface ExpenseCategoryCardProps {
    category: ExpenseCategory;
    totalAmount: number;
    isSelected?: boolean;
    href?: string;
    subtitle?: string;
}

export function ExpenseCategoryCard({
    category,
    totalAmount,
    isSelected,
    href,
    subtitle,
}: ExpenseCategoryCardProps) {
    const colors = getColorClasses(category.color);

    const content = (
        <>
            <div className="flex items-center gap-3 mb-2">
                <div className={`p-2 rounded-lg ${colors.bg}`}>
                    <CategoryIcon iconName={category.icon} className={`w-4 h-4 ${colors.text}`} />
                </div>
                <h3 className="font-semibold">{category.name}</h3>
            </div>

            {/* Monthly rate as primary metric if available */}
            <p className="text-xl font-bold">{subtitle || `$${formatMoney(totalAmount)}`}</p>

            {/* Period total as secondary if subtitle exists */}
            {subtitle && (
                <p className="text-sm text-slate-400">${formatMoney(totalAmount)} this period</p>
            )}
        </>
    );

    const className = `
        block w-full text-left glass rounded-2xl p-4 card-hover transition-all duration-200
        ${isSelected ? `ring-2 ring-offset-2 ring-offset-slate-900 ${colors.ring}` : ""}
    `;

    if (href) {
        return (
            <Link href={href} className={className}>
                {content}
            </Link>
        );
    }

    return <div className={className}>{content}</div>;
}
