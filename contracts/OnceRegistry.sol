// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title OnceRegistry
/// @notice The public record behind Once: which platform holds a user's sealed KYC
///         parcel, for what purpose and until when, and every time anyone asked to
///         open it. Documents never touch the chain, only their fingerprints.
///
/// The rules it enforces:
///   - a platform has exactly three compliance officers;
///   - a user grants consent per platform, with a purpose and an expiry, and can
///     revoke it at any time;
///   - opening a parcel takes two different officers: one requests, another
///     approves, and the approver records the fingerprint of the sealed share
///     they hand over (the "grant");
///   - nothing can be requested or approved once consent is revoked or expired,
///     and an approval must come within REQUEST_TTL of the request.
contract OnceRegistry {
    uint8 public constant OFFICERS = 3;
    uint64 public constant REQUEST_TTL = 1 days;

    struct Platform {
        string name;
        address admin;
        address[3] officers;
    }

    struct Consent {
        address user;
        uint256 platformId;
        bytes32 parcelHash;
        string purpose;
        uint64 grantedAt;
        uint64 expiresAt;
        bool revoked;
    }

    enum Status { None, Pending, Approved, Denied }

    struct Request {
        uint256 consentId;
        address requester;
        uint8 requesterIndex;
        string reason;
        uint64 requestedAt;
        Status status;
        address decidedBy;
        uint8 deciderIndex;
        bytes32 grantHash;
        uint64 decidedAt;
    }

    Platform[] private _platforms;
    Consent[] private _consents;
    Request[] private _requests;

    mapping(address => uint256[]) private _consentsOf;
    mapping(uint256 => uint256[]) private _requestsOf; // consentId => requestIds

    event PlatformRegistered(uint256 indexed platformId, string name, address indexed admin, address[3] officers);
    event ConsentGranted(uint256 indexed consentId, address indexed user, uint256 indexed platformId, bytes32 parcelHash, string purpose, uint64 expiresAt);
    event ConsentRevoked(uint256 indexed consentId, address indexed user, uint256 indexed platformId);
    event AccessRequested(uint256 indexed requestId, uint256 indexed consentId, address indexed requester, uint8 requesterIndex, string reason);
    event AccessApproved(uint256 indexed requestId, uint256 indexed consentId, address indexed approver, uint8 approverIndex, bytes32 grantHash);
    event AccessDenied(uint256 indexed requestId, uint256 indexed consentId, address indexed denier, uint8 denierIndex);

    error NotOfficer();
    error DuplicateOfficer();
    error ZeroAddress();
    error EmptyName();
    error UnknownPlatform();
    error UnknownConsent();
    error UnknownRequest();
    error NotConsentOwner();
    error ConsentInactive();
    error BadExpiry();
    error EmptyParcel();
    error AlreadyDecided();
    error SelfApproval();
    error RequestExpired();
    error EmptyGrant();

    // ---------- platforms ----------

    function registerPlatform(string calldata name, address[3] calldata officers) external returns (uint256 platformId) {
        if (bytes(name).length == 0) revert EmptyName();
        for (uint256 i; i < OFFICERS; ++i) {
            if (officers[i] == address(0)) revert ZeroAddress();
            for (uint256 j; j < i; ++j) if (officers[i] == officers[j]) revert DuplicateOfficer();
        }
        platformId = _platforms.length;
        _platforms.push(Platform({name: name, admin: msg.sender, officers: officers}));
        emit PlatformRegistered(platformId, name, msg.sender, officers);
    }

    /// @return index 0, 1 or 2; reverts if `who` is not an officer of the platform.
    function officerIndex(uint256 platformId, address who) public view returns (uint8 index) {
        Platform storage p = _platform(platformId);
        for (uint8 i; i < OFFICERS; ++i) if (p.officers[i] == who) return i;
        revert NotOfficer();
    }

    // ---------- consent ----------

    function grantConsent(uint256 platformId, bytes32 parcelHash, string calldata purpose, uint64 expiresAt)
        external
        returns (uint256 consentId)
    {
        _platform(platformId);
        if (parcelHash == bytes32(0)) revert EmptyParcel();
        if (expiresAt <= block.timestamp) revert BadExpiry();
        consentId = _consents.length;
        _consents.push(Consent({
            user: msg.sender,
            platformId: platformId,
            parcelHash: parcelHash,
            purpose: purpose,
            grantedAt: uint64(block.timestamp),
            expiresAt: expiresAt,
            revoked: false
        }));
        _consentsOf[msg.sender].push(consentId);
        emit ConsentGranted(consentId, msg.sender, platformId, parcelHash, purpose, expiresAt);
    }

    function revokeConsent(uint256 consentId) external {
        Consent storage c = _consent(consentId);
        if (c.user != msg.sender) revert NotConsentOwner();
        if (c.revoked) revert ConsentInactive();
        c.revoked = true;
        emit ConsentRevoked(consentId, msg.sender, c.platformId);
    }

    function isActive(uint256 consentId) public view returns (bool) {
        Consent storage c = _consent(consentId);
        return !c.revoked && block.timestamp < c.expiresAt;
    }

    // ---------- access: two different officers ----------

    function requestAccess(uint256 consentId, string calldata reason) external returns (uint256 requestId) {
        Consent storage c = _consent(consentId);
        if (!isActive(consentId)) revert ConsentInactive();
        uint8 idx = officerIndex(c.platformId, msg.sender);
        requestId = _requests.length;
        _requests.push(Request({
            consentId: consentId,
            requester: msg.sender,
            requesterIndex: idx,
            reason: reason,
            requestedAt: uint64(block.timestamp),
            status: Status.Pending,
            decidedBy: address(0),
            deciderIndex: 0,
            grantHash: bytes32(0),
            decidedAt: 0
        }));
        _requestsOf[consentId].push(requestId);
        emit AccessRequested(requestId, consentId, msg.sender, idx, reason);
    }

    /// @param grantHash SHA-256 of the sealed share the approver hands to the requester.
    function approveAccess(uint256 requestId, bytes32 grantHash) external {
        (Request storage r, uint8 idx) = _decide(requestId);
        if (grantHash == bytes32(0)) revert EmptyGrant();
        r.status = Status.Approved;
        r.grantHash = grantHash;
        emit AccessApproved(requestId, r.consentId, msg.sender, idx, grantHash);
    }

    function denyAccess(uint256 requestId) external {
        (Request storage r, uint8 idx) = _decide(requestId);
        r.status = Status.Denied;
        emit AccessDenied(requestId, r.consentId, msg.sender, idx);
    }

    function _decide(uint256 requestId) private returns (Request storage r, uint8 idx) {
        if (requestId >= _requests.length) revert UnknownRequest();
        r = _requests[requestId];
        if (r.status != Status.Pending) revert AlreadyDecided();
        if (!isActive(r.consentId)) revert ConsentInactive();
        if (block.timestamp > r.requestedAt + REQUEST_TTL) revert RequestExpired();
        idx = officerIndex(_consents[r.consentId].platformId, msg.sender);
        if (msg.sender == r.requester) revert SelfApproval();
        r.decidedBy = msg.sender;
        r.deciderIndex = idx;
        r.decidedAt = uint64(block.timestamp);
    }

    // ---------- reads for the dashboard ----------

    function platformCount() external view returns (uint256) { return _platforms.length; }
    function consentCount() external view returns (uint256) { return _consents.length; }
    function requestCount() external view returns (uint256) { return _requests.length; }

    function getPlatform(uint256 platformId) external view returns (Platform memory) { return _platform(platformId); }
    function getConsent(uint256 consentId) external view returns (Consent memory) { return _consent(consentId); }

    function getRequest(uint256 requestId) external view returns (Request memory) {
        if (requestId >= _requests.length) revert UnknownRequest();
        return _requests[requestId];
    }

    function consentsOf(address user) external view returns (uint256[] memory) { return _consentsOf[user]; }
    function requestsOf(uint256 consentId) external view returns (uint256[] memory) { return _requestsOf[consentId]; }

    function _platform(uint256 platformId) private view returns (Platform storage) {
        if (platformId >= _platforms.length) revert UnknownPlatform();
        return _platforms[platformId];
    }

    function _consent(uint256 consentId) private view returns (Consent storage) {
        if (consentId >= _consents.length) revert UnknownConsent();
        return _consents[consentId];
    }
}
