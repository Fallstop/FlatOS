"use server";

import { auth } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { expenseCategories, expenseMatchingRules, expenseTransactions } from "@/lib/db/schema";
import { eq, desc } from "drizzle-orm";
import {
    manuallyMatchExpense,
    rematchAllExpenseTransactions,
    seedDefaultExpenseData,
    validateRegexPattern,
} from "./expense-matching";

// ============================================
// Expense Category Actions
// ============================================

export async function getExpenseCategoriesAction() {
    const session = await auth();
    if (!session?.user?.id) {
        return [];
    }

    return await db
        .select()
        .from(expenseCategories)
        .orderBy(expenseCategories.sortOrder);
}

export async function addExpenseCategoryAction(formData: FormData) {
    const session = await auth();
    if (!session?.user || session.user.role !== "admin") {
        return { error: "Unauthorized - admin access required" };
    }

    const name = formData.get("name")?.toString().trim();
    const icon = formData.get("icon")?.toString().trim() || "Tag";
    const color = formData.get("color")?.toString().trim() || "slate";
    const trackAllotments = formData.get("trackAllotments") === "true";
    const sortOrderStr = formData.get("sortOrder")?.toString();

    if (!name) {
        return { error: "Name is required" };
    }

    // Generate slug from name
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
    if (!slug) {
        return { error: "Name must contain at least one letter or number" };
    }

    // Check if slug exists
    const existing = await db
        .select()
        .from(expenseCategories)
        .where(eq(expenseCategories.slug, slug))
        .limit(1);

    if (existing.length > 0) {
        return { error: "A category with this name already exists" };
    }

    const parsedSortOrder = sortOrderStr ? parseInt(sortOrderStr, 10) : 100;
    const sortOrder = Number.isFinite(parsedSortOrder) ? parsedSortOrder : 100;

    try {
        await db.insert(expenseCategories).values({
            name,
            slug,
            icon,
            color,
            trackAllotments,
            sortOrder,
            isActive: true,
        });

        revalidatePath("/expenses");
        revalidatePath("/transactions");
        return { success: true };
    } catch (error) {
        console.error("Error adding expense category:", error);
        return { error: "Failed to add category" };
    }
}

export async function updateExpenseCategoryAction(formData: FormData) {
    const session = await auth();
    if (!session?.user || session.user.role !== "admin") {
        return { error: "Unauthorized - admin access required" };
    }

    const id = formData.get("id")?.toString();
    const name = formData.get("name")?.toString().trim();
    const icon = formData.get("icon")?.toString().trim();
    const color = formData.get("color")?.toString().trim();
    const trackAllotments = formData.get("trackAllotments") === "true";
    const sortOrderStr = formData.get("sortOrder")?.toString();
    const rawIsActive = formData.get("isActive")?.toString();
    const isActive = rawIsActive !== undefined ? rawIsActive !== "false" : undefined;

    if (!id) {
        return { error: "Category ID is required" };
    }

    if (!name) {
        return { error: "Name is required" };
    }

    const parsedSort = sortOrderStr ? parseInt(sortOrderStr, 10) : undefined;
    const sortOrder = parsedSort !== undefined && Number.isFinite(parsedSort) ? parsedSort : undefined;

    try {
        await db
            .update(expenseCategories)
            .set({
                name,
                icon: icon || undefined,
                color: color || undefined,
                trackAllotments,
                sortOrder,
                ...(isActive !== undefined ? { isActive } : {}),
            })
            .where(eq(expenseCategories.id, id));

        revalidatePath("/expenses");
        revalidatePath("/transactions");
        return { success: true };
    } catch (error) {
        console.error("Error updating expense category:", error);
        return { error: "Failed to update category" };
    }
}

export async function deleteExpenseCategoryAction(id: string) {
    const session = await auth();
    if (!session?.user || session.user.role !== "admin") {
        return { error: "Unauthorized - admin access required" };
    }

    if (!id) {
        return { error: "Category ID is required" };
    }

    try {
        // Delete will cascade to rules and expense_transactions
        await db.delete(expenseCategories).where(eq(expenseCategories.id, id));

        revalidatePath("/expenses");
        revalidatePath("/transactions");
        return { success: true };
    } catch (error) {
        console.error("Error deleting expense category:", error);
        return { error: "Failed to delete category" };
    }
}

// ============================================
// Expense Matching Rule Actions
// ============================================

export async function getExpenseRulesAction(categoryId?: string) {
    const session = await auth();
    if (!session?.user?.id) {
        return [];
    }

    if (categoryId) {
        return await db
            .select()
            .from(expenseMatchingRules)
            .where(eq(expenseMatchingRules.categoryId, categoryId))
            .orderBy(desc(expenseMatchingRules.priority));
    }

    return await db
        .select()
        .from(expenseMatchingRules)
        .orderBy(desc(expenseMatchingRules.priority));
}

export async function addExpenseRuleAction(formData: FormData) {
    const session = await auth();
    if (!session?.user || session.user.role !== "admin") {
        return { error: "Unauthorized - admin access required" };
    }

    const categoryId = formData.get("categoryId")?.toString();
    const name = formData.get("name")?.toString().trim();
    const priorityStr = formData.get("priority")?.toString();
    const merchantPattern = formData.get("merchantPattern")?.toString().trim() || null;
    const descriptionPattern = formData.get("descriptionPattern")?.toString().trim() || null;
    const accountPattern = formData.get("accountPattern")?.toString().trim() || null;
    const akahuCategory = formData.get("akahuCategory")?.toString().trim() || null;
    const rawMatchMode = formData.get("matchMode")?.toString();
    const matchMode: "any" | "all" = rawMatchMode === "all" ? "all" : "any";
    const isRegex = formData.get("isRegex") === "true";

    if (!categoryId) {
        return { error: "Category is required" };
    }

    if (!name) {
        return { error: "Rule name is required" };
    }

    // At least one pattern must be provided
    if (!merchantPattern && !descriptionPattern && !accountPattern && !akahuCategory) {
        return { error: "At least one matching pattern is required" };
    }

    if (isRegex) {
        for (const p of [merchantPattern, descriptionPattern, accountPattern]) {
            if (p) {
                const regexErr = validateRegexPattern(p);
                if (regexErr) return { error: regexErr };
            }
        }
    }

    const parsedPriority = priorityStr ? parseInt(priorityStr, 10) : 100;
    const priority = Number.isFinite(parsedPriority) ? parsedPriority : 100;

    try {
        await db.insert(expenseMatchingRules).values({
            categoryId,
            name,
            priority,
            merchantPattern,
            descriptionPattern,
            accountPattern,
            akahuCategory,
            matchMode,
            isRegex,
            isActive: true,
        });

        revalidatePath("/expenses");
        revalidatePath("/transactions");
        return { success: true };
    } catch (error) {
        console.error("Error adding expense rule:", error);
        return { error: "Failed to add rule" };
    }
}

export async function updateExpenseRuleAction(formData: FormData) {
    const session = await auth();
    if (!session?.user || session.user.role !== "admin") {
        return { error: "Unauthorized - admin access required" };
    }

    const id = formData.get("id")?.toString();
    const categoryId = formData.get("categoryId")?.toString() || undefined;
    const name = formData.get("name")?.toString().trim();
    const priorityStr = formData.get("priority")?.toString();
    const merchantPattern = formData.get("merchantPattern")?.toString().trim() || null;
    const descriptionPattern = formData.get("descriptionPattern")?.toString().trim() || null;
    const accountPattern = formData.get("accountPattern")?.toString().trim() || null;
    const akahuCategory = formData.get("akahuCategory")?.toString().trim() || null;
    const rawMatchMode = formData.get("matchMode")?.toString();
    const matchMode: "any" | "all" = rawMatchMode === "all" ? "all" : "any";
    const isRegex = formData.get("isRegex") === "true";
    const rawIsActive = formData.get("isActive")?.toString();
    const isActive = rawIsActive !== undefined ? rawIsActive !== "false" : undefined;

    if (!id) {
        return { error: "Rule ID is required" };
    }

    if (!name) {
        return { error: "Rule name is required" };
    }

    if (!merchantPattern && !descriptionPattern && !accountPattern && !akahuCategory) {
        return { error: "At least one matching pattern is required" };
    }

    if (isRegex) {
        for (const p of [merchantPattern, descriptionPattern, accountPattern]) {
            if (p) {
                const regexErr = validateRegexPattern(p);
                if (regexErr) return { error: regexErr };
            }
        }
    }

    if (categoryId) {
        const [cat] = await db
            .select({ id: expenseCategories.id })
            .from(expenseCategories)
            .where(eq(expenseCategories.id, categoryId))
            .limit(1);
        if (!cat) {
            return { error: "Selected category not found" };
        }
    }

    const parsedPriority = priorityStr ? parseInt(priorityStr, 10) : undefined;
    const priority = parsedPriority !== undefined && Number.isFinite(parsedPriority) ? parsedPriority : undefined;

    try {
        await db
            .update(expenseMatchingRules)
            .set({
                ...(categoryId ? { categoryId } : {}),
                name,
                priority,
                merchantPattern,
                descriptionPattern,
                accountPattern,
                akahuCategory,
                matchMode,
                isRegex,
                ...(isActive !== undefined ? { isActive } : {}),
            })
            .where(eq(expenseMatchingRules.id, id));

        revalidatePath("/expenses");
        revalidatePath("/transactions");
        return { success: true };
    } catch (error) {
        console.error("Error updating expense rule:", error);
        return { error: "Failed to update rule" };
    }
}

export async function deleteExpenseRuleAction(id: string) {
    const session = await auth();
    if (!session?.user || session.user.role !== "admin") {
        return { error: "Unauthorized - admin access required" };
    }

    if (!id) {
        return { error: "Rule ID is required" };
    }

    try {
        db.transaction((tx) => {
            tx.update(expenseTransactions)
                .set({ matchedRuleId: null })
                .where(eq(expenseTransactions.matchedRuleId, id))
                .run();
            tx.delete(expenseMatchingRules).where(eq(expenseMatchingRules.id, id)).run();
        });

        revalidatePath("/expenses");
        revalidatePath("/transactions");
        return { success: true };
    } catch (error) {
        console.error("Error deleting expense rule:", error);
        return { error: "Failed to delete rule" };
    }
}

// ============================================
// Expense Transaction Actions
// ============================================

export async function manuallyMatchExpenseAction(
    transactionId: string,
    categoryId: string | null
) {
    const session = await auth();
    if (!session?.user?.id || session.user.role !== "admin") {
        return { error: "Unauthorized - admin access required" };
    }

    try {
        const result = await manuallyMatchExpense(transactionId, categoryId);
        if (!result) {
            return { error: "Failed to update expense match" };
        }

        revalidatePath("/expenses");
        revalidatePath("/transactions");
        return { success: true };
    } catch (error) {
        console.error("Error manually matching expense:", error);
        return { error: "Failed to update expense match" };
    }
}

export async function rematchAllExpensesAction() {
    const session = await auth();
    if (!session?.user || session.user.role !== "admin") {
        return { error: "Unauthorized - admin access required" };
    }

    try {
        const result = await rematchAllExpenseTransactions();
        revalidatePath("/expenses");
        revalidatePath("/transactions");
        return { success: true, ...result };
    } catch (error) {
        console.error("Error rematching expenses:", error);
        return { error: "Failed to rematch expenses" };
    }
}

export async function seedExpenseDataAction() {
    const session = await auth();
    if (!session?.user || session.user.role !== "admin") {
        return { error: "Unauthorized - admin access required" };
    }

    try {
        await seedDefaultExpenseData();
        revalidatePath("/expenses");
        return { success: true };
    } catch (error) {
        console.error("Error seeding expense data:", error);
        return { error: "Failed to seed expense data" };
    }
}

// ============================================
// Export/Import Actions
// ============================================

interface ExportedCategory {
    name: string;
    slug: string;
    icon: string;
    color: string;
    trackAllotments: boolean;
    sortOrder: number;
    isActive: boolean;
}

interface ExportedRule {
    categorySlug: string;
    name: string;
    priority: number;
    merchantPattern: string | null;
    descriptionPattern: string | null;
    accountPattern: string | null;
    akahuCategory: string | null;
    matchMode: "any" | "all";
    isRegex: boolean;
    isActive: boolean;
}

interface ImportData {
    categories: ExportedCategory[];
    rules: ExportedRule[];
}

export async function importExpenseDataAction(jsonData: string) {
    const session = await auth();
    if (!session?.user || session.user.role !== "admin") {
        return { error: "Unauthorized - admin access required" };
    }

    let data: ImportData;
    try {
        data = JSON.parse(jsonData);
    } catch {
        return { error: "Invalid JSON format" };
    }

    if (!Array.isArray(data.categories) || !Array.isArray(data.rules)) {
        return { error: "Invalid data format: missing categories or rules array" };
    }

    let categoriesImported = 0;
    let rulesImported = 0;
    const errors: string[] = [];

    try {
        // Upsert categories by slug so existing category IDs — and every
        // historical/manual expense categorization pointing at them — survive
        // the import. Only categories absent from the import file are removed.
        db.transaction((tx) => {
            const existingCategories = tx.select().from(expenseCategories).all();
            const existingBySlug = new Map(existingCategories.map((c) => [c.slug, c]));
            const importedSlugs = new Set(data.categories.map((c) => c.slug));

            // Remove categories not present in the import FIRST so renaming an
            // existing category to a removed category's name won't hit UNIQUE.
            for (const cat of existingCategories) {
                if (!importedSlugs.has(cat.slug)) {
                    tx.delete(expenseCategories).where(eq(expenseCategories.id, cat.id)).run();
                }
            }

            const categorySlugToId = new Map<string, string>();

            for (const cat of data.categories) {
                const values = {
                    name: cat.name,
                    icon: cat.icon,
                    color: cat.color,
                    trackAllotments: cat.trackAllotments ?? false,
                    sortOrder: cat.sortOrder ?? 0,
                    isActive: cat.isActive ?? true,
                };

                const existing = existingBySlug.get(cat.slug);
                if (existing) {
                    tx.update(expenseCategories)
                        .set(values)
                        .where(eq(expenseCategories.id, existing.id))
                        .run();
                    categorySlugToId.set(cat.slug, existing.id);
                } else {
                    const [inserted] = tx
                        .insert(expenseCategories)
                        .values({ ...values, slug: cat.slug })
                        .returning()
                        .all();
                    categorySlugToId.set(cat.slug, inserted.id);
                }
                categoriesImported++;
            }

            // Rules are fully replaced; clear stale rule references first.
            tx.update(expenseTransactions).set({ matchedRuleId: null }).run();
            tx.delete(expenseMatchingRules).run();

            for (const rule of data.rules) {
                const categoryId = categorySlugToId.get(rule.categorySlug);
                if (!categoryId) {
                    errors.push(`Rule "${rule.name}" references unknown category "${rule.categorySlug}"`);
                    continue;
                }
                if (rule.isRegex) {
                    const badRegex = [rule.merchantPattern, rule.descriptionPattern, rule.accountPattern]
                        .filter((p): p is string => Boolean(p))
                        .map(validateRegexPattern)
                        .find((err) => err !== null);
                    if (badRegex) {
                        errors.push(`Rule "${rule.name}": ${badRegex}`);
                        continue;
                    }
                }

                tx.insert(expenseMatchingRules)
                    .values({
                        categoryId,
                        name: rule.name,
                        priority: Number.isFinite(rule.priority) ? rule.priority : 100,
                        merchantPattern: rule.merchantPattern,
                        descriptionPattern: rule.descriptionPattern,
                        accountPattern: rule.accountPattern,
                        akahuCategory: rule.akahuCategory,
                        matchMode: rule.matchMode === "all" ? "all" : "any",
                        isRegex: rule.isRegex ?? false,
                        isActive: rule.isActive ?? true,
                    })
                    .run();
                rulesImported++;
            }
        });
    } catch (error) {
        console.error("Error importing expense data:", error);
        return { error: "Failed to import expense data — existing data was left untouched" };
    }

    revalidatePath("/expenses");
    revalidatePath("/transactions");

    return {
        success: true,
        categoriesImported,
        rulesImported,
        errors: errors.length > 0 ? errors : undefined,
    };
}
