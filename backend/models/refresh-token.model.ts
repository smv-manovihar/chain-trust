import { Schema, model, Document, Types } from 'mongoose';

export interface IDeviceInfo {
	userAgent: string;
	ipAddress: string;
	deviceId: string;
	deviceName: string;
}

export interface IRefreshToken extends Document {
	_id: Types.ObjectId;
	token: string;
	userId: Types.ObjectId;
	expiresAt: Date;
	deviceInfo: IDeviceInfo;
	isActive: boolean;
	/** Access tokens issued to this session that may still be valid. */
	accessTokens: { token: string; expiresAt: Date }[];
	/** The token just rotated out, still honoured for a moment for parallel refreshes. */
	previousToken?: string | null;
	previousTokenValidUntil?: Date | null;
	lastUsed: Date;
	createdAt: Date;
	updatedAt: Date;
}

const refreshTokenSchema = new Schema<IRefreshToken>(
	{
		token: { type: String, required: true, unique: true },
		userId: {
			type: Schema.Types.ObjectId,
			ref: 'User',
			required: true,
		},
		expiresAt: {
			type: Date,
			required: true,
		},
		deviceInfo: {
			userAgent: { type: String, default: '' },
			ipAddress: { type: String, default: '' },
			deviceId: { type: String, required: true },
			deviceName: { type: String, default: 'Unknown Device' },
		},
		isActive: {
			type: Boolean,
			default: true,
		},
		accessTokens: [{ _id: false, token: String, expiresAt: Date }],
		previousToken: { type: String, default: null, index: true },
		previousTokenValidUntil: { type: Date, default: null },
		lastUsed: {
			type: Date,
			default: Date.now,
		},
	},
	{
		timestamps: true,
		collection: 'refreshtokens',
	},
);

refreshTokenSchema.index({ userId: 1 });
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
refreshTokenSchema.index({ userId: 1, 'deviceInfo.deviceId': 1 });
refreshTokenSchema.index({ isActive: 1 });

const RefreshToken = model<IRefreshToken>('RefreshToken', refreshTokenSchema);

export default RefreshToken;
