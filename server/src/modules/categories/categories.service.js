'use strict';

const prisma = require('../../lib/prisma');
const { notFound, conflict, badRequest } = require('../../lib/errors');

const toDTO = (c) => ({
  id: c.id,
  name: c.name,
  color: c.color,
  icon: c.icon,
  itemCount: c._count?.items ?? 0,
  createdAt: c.createdAt,
  updatedAt: c.updatedAt,
});

const withCount = { _count: { select: { items: { where: { deletedAt: null } } } } };

async function list(userId) {
  const rows = await prisma.category.findMany({ where: { userId }, include: withCount, orderBy: { name: 'asc' } });
  return rows.map(toDTO);
}

async function findOwned(userId, id) {
  const category = await prisma.category.findFirst({ where: { id, userId } });
  if (!category) throw notFound('Category not found');
  return category;
}

async function assertNameFree(userId, name, exceptId) {
  const clash = await prisma.category.findFirst({ where: { userId, name, ...(exceptId ? { id: { not: exceptId } } : {}) } });
  if (clash) throw conflict(`You already have a category called "${name}".`);
}

async function create(userId, input) {
  await assertNameFree(userId, input.name);
  const category = await prisma.category.create({ data: { ...input, userId }, include: withCount });
  return toDTO(category);
}

async function update(userId, id, input) {
  await findOwned(userId, id);
  if (input.name) await assertNameFree(userId, input.name, id);
  const category = await prisma.category.update({ where: { id }, data: input, include: withCount });
  return toDTO(category);
}

/**
 * Delete a category. Its items either move to `moveTo` (another of the user's
 * categories) or become uncategorised.
 */
async function remove(userId, id, { moveTo } = {}) {
  await findOwned(userId, id);
  if (moveTo) {
    if (moveTo === id) throw badRequest('Choose a different category to move items to.');
    await findOwned(userId, moveTo);
  }
  await prisma.$transaction([
    prisma.item.updateMany({ where: { userId, categoryId: id }, data: { categoryId: moveTo || null } }),
    prisma.category.delete({ where: { id } }),
  ]);
}

module.exports = { list, create, update, remove };
