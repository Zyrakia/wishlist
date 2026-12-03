import { form, getRequestEvent, query } from '$app/server';
import { CredentialsSchema } from '$lib/schemas/auth';
import { GroupSchema } from '$lib/schemas/group';
import { verifyAuth } from '$lib/server/auth';
import { sendEmail } from '$lib/server/email';
import { GroupsService } from '$lib/server/services/groups';
import { ReservationsService } from '$lib/server/services/reservations';
import { UsersService } from '$lib/server/services/users';
import { unwrap } from '$lib/server/util/service';
import { UrlBuilder } from '$lib/util/url';
import { strBoolean } from '$lib/util/zod';
import { randomUUID } from 'crypto';
import z from 'zod';

import { error, redirect } from '@sveltejs/kit';

import { resolveMe } from './auth.remote';

const isGroupMember = async (groupId: string) => {
	const user = verifyAuth();
	const membership = unwrap(
		await GroupsService.getMembershipByGroupIdAndUserId(groupId, user.id),
	);
	return !!membership;
};

export const createGroup = form(GroupSchema, async (data, invalid) => {
	const user = verifyAuth();

	const existing = unwrap(await GroupsService.getByOwnerId(user.id));
	if (existing) invalid('You can only own one group');

	const group = unwrap(
		await GroupsService.create({
			id: randomUUID(),
			ownerId: user.id,
			memberLimit: 25,
			...data,
		}),
	);

	redirect(303, UrlBuilder.from('/groups').segment(group.id).toPath());
});

export const updateGroup = form(GroupSchema.partial(), async (data) => {
	const {
		params: { group_id },
	} = getRequestEvent();

	const user = verifyAuth();
	if (!group_id) error(400, 'A group ID is required');

	const group = unwrap(await GroupsService.getByIdForOwner(group_id, user.id));
	if (!group) error(400, 'Invalid group ID provided');

	unwrap(await GroupsService.updateById(group_id, data));
	redirect(303, UrlBuilder.from('/groups').segment(group.id).toPath());
});

export const deleteGroup = form(
	z.object({ confirm: z.union([z.boolean(), strBoolean()]) }),
	async ({ confirm }) => {
		const {
			params: { group_id },
		} = getRequestEvent();

		const user = verifyAuth();
		if (!group_id) error(400, 'A group ID is required');
		if (!confirm)
			redirect(
				303,
				UrlBuilder.from('/groups').segment(group_id).segment('delete-confirm').toPath(),
			);

		const group = unwrap(await GroupsService.getByIdForOwner(group_id, user.id));
		if (!group) error(400, 'Invalid group ID provided');

		unwrap(await GroupsService.deleteById(group.id));
		redirect(303, '/');
	},
);

export const issueGroupInvite = form(
	z.object({ targetEmail: CredentialsSchema.shape.email }),
	async ({ targetEmail }, invalid) => {
		const {
			params: { group_id },
			url,
		} = getRequestEvent();

		const user = verifyAuth();
		if (!group_id) error(400, 'A group ID is required');

		const group = unwrap(
			await GroupsService.getByIdWithInviteCountsForOwner(group_id, user.id),
		);

		if (!group) error(400, 'Invalid group ID provided');
		if (group.memberCount >= group.memberLimit) invalid('The group is alrady full');
		else if (group.memberCount + group.inviteCount >= group.memberLimit)
			invalid('Too many pending invites');

		const existingUser = unwrap(await UsersService.getByEmail(targetEmail));

		if (existingUser) {
			const existingMembership = unwrap(
				await GroupsService.getMembershipByGroupIdAndUserId(group.id, existingUser.id),
			);
			if (existingMembership) invalid('User is already a member');
		}

		const existingInvite = unwrap(
			await GroupsService.getInviteByGroupIdAndEmail(group.id, targetEmail),
		);
		if (existingInvite) invalid('User is already invited');

		const secret = randomUUID();
		const [createdInvite] = unwrap(
			await GroupsService.createInvite({ groupId: group.id, targetEmail, id: secret }),
		);

		await sendEmail(targetEmail, {
			template: {
				id: '0cad8285-fea4-43c2-8837-641554ed5841',
				variables: {
					SENDER: group.owner.name,
					GROUP: group.name,
					INVITE_LINK: UrlBuilder.from('/groups/invite')
						.segment(createdInvite.id)
						.toAbsolute(url),
				},
			},
		});

		redirect(303, UrlBuilder.from('/groups').segment(group.id).toPath());
	},
);

export const revokeGroupInvite = form(z.object({ inviteId: z.string() }), async ({ inviteId }) => {
	const {
		params: { group_id },
	} = getRequestEvent();

	const user = verifyAuth();
	if (!group_id) error(400, 'A group ID is required');

	const group = unwrap(await GroupsService.getByIdForOwner(group_id, user.id));
	if (!group) error(400, 'Invalid group ID provided');

	unwrap(await GroupsService.deleteInviteById(inviteId, group.id));
	redirect(303, UrlBuilder.from('/groups').segment(group.id).toPath());
});

export const resolveGroupInvite = form(
	z.object({ inviteId: z.string(), decision: z.enum(['accept', 'decline']) }),
	async ({ inviteId, decision }, invalid) => {
		const user = await resolveMe({});
		if (!user) error(401);

		const invite = unwrap(await GroupsService.getInviteById(inviteId));

		if (!invite) return invalid(invalid.inviteId('Invite invalid or expired'));
		if (invite.targetEmail !== user.email) invalid(invalid.inviteId('This is not your invite'));

		if (decision === 'decline') {
			unwrap(await GroupsService.deleteInviteById(invite.id, invite.groupId));
			redirect(303, '/');
		}

		const group = unwrap(await GroupsService.getByIdWithMemberCount(invite.groupId));

		if (!group) return invalid(invalid.inviteId('Group does not exist'));
		if (group.memberCount >= group.memberLimit)
			return invalid(invalid.inviteId('Group is full'));

		unwrap(await GroupsService.acceptInvite(invite.groupId, user.id, invite.id));
		redirect(303, '/');
	},
);

export const removeGroupMember = form(z.object({ targetId: z.string() }), async ({ targetId }) => {
	const {
		params: { group_id },
	} = getRequestEvent();

	const user = verifyAuth();
	if (!group_id) error(400, 'A group ID is required');

	const group = unwrap(await GroupsService.getById(group_id));
	if (!group) error(400, 'Invalid group ID provided');

	if (group.ownerId === targetId) error(400, 'Cannot remove group owner');
	if (group.ownerId !== user.id && user.id !== targetId)
		error(403, 'Cannot modify other members of this group');

	const membership = unwrap(
		await GroupsService.getMembershipByGroupIdAndUserId(group.id, targetId),
	);
	if (!membership) error(400, 'User is not an active member');

	unwrap(await GroupsService.deleteMembershipByGroupIdAndUserId(group.id, targetId));
	unwrap(await ReservationsService.cleanAfterGroupExit(targetId));

	redirect(303, UrlBuilder.from('/groups').segment(group.id).toPath());
});

export const getMyInvites = query(async () => {
	const user = await resolveMe({});
	if (!user) return [];
	return unwrap(await GroupsService.listInvitesByEmail(user.email));
});

const MEMBER_LIST_LIMIT = 4;

export const getGroupActivity = query(async () => {
	const ACTIVITY_LIMIT = 10;
	const USER_ACTIVITY_LIMIT = 5;

	const user = verifyAuth();

	const memberships = unwrap(await GroupsService.listActivityByUserId(user.id));
	const shownListIds = new Set<string>();

	return memberships.map(({ group }) => {
		const recent = group.members
			.flatMap(({ user }) =>
				user.wishlists.slice(0, USER_ACTIVITY_LIMIT).map((list) => ({ list, user })),
			)
			.filter(({ list }) => !shownListIds.has(list.id))
			.sort((a, b) => b.list.activityAt.getTime() - a.list.activityAt.getTime())
			.slice(0, ACTIVITY_LIMIT);

		recent.forEach(({ list }) => shownListIds.add(list.id));

		const owners = [...Map.groupBy(recent, (entry) => entry.user.id).values()].map(
			(entries) => {
				const { id, name, wishlists } = entries[0].user;
				return {
					user: { id, name },
					lists: entries.map((entry) => entry.list),
					hasMore: wishlists.length > entries.length,
				};
			},
		);

		return {
			group: { ...group, members: undefined },
			memberCount: group.members.length,
			owners,
		};
	});
});

export const getOwnedGroup = query(async () => {
	const user = verifyAuth();
	return unwrap(await GroupsService.getByOwnerId(user.id));
});

export const getGroupById = query(z.object({ groupId: z.string() }), async ({ groupId }) => {
	if (!(await isGroupMember(groupId))) return;
	return unwrap(await GroupsService.getByIdWithOwner(groupId));
});

export const getGroupMembers = query(z.object({ groupId: z.string() }), async ({ groupId }) => {
	if (!(await isGroupMember(groupId))) error(404);
	const memberships = unwrap(
		await GroupsService.listMembersWithListsByGroupId(groupId, MEMBER_LIST_LIMIT + 1),
	);

	return memberships.map(({ user }) => ({
		user: { id: user.id, name: user.name },
		lists: user.wishlists.slice(0, MEMBER_LIST_LIMIT),
		hasMore: user.wishlists.length > MEMBER_LIST_LIMIT,
	}));
});

export const getGroupInvites = query(z.object({ groupId: z.string() }), async ({ groupId }) => {
	const user = verifyAuth();
	const group = unwrap(await GroupsService.getByIdForOwner(groupId, user.id));
	if (!group) error(404);

	return unwrap(await GroupsService.listInvitesByGroupId(groupId));
});

export const getGroupInvite = query(z.object({ inviteId: z.string() }), async ({ inviteId }) => {
	return unwrap(await GroupsService.getInviteByIdWithGroup(inviteId));
});
