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
///     and an approval must come within REQUEST_TTL of the request;
///   - every request and every approval carries the officer's ML-DSA-87
///     signature, checked here, on chain, against the key the officer
///     registered with QoreChain (with proof of possession). The EVM
///     transaction itself is signed with secp256k1, which a quantum computer
///     could break; the ML-DSA-87 signature is what an attacker holding only a
///     broken secp256k1 key cannot make.
///
/// Post-quantum checks use QoreChain's precompiles, active on testnet
/// (qorechain-diana):
///   0x0a02  pqcKeyStatus(address) -> the account's registered ML-DSA-87 key
///   0x0a01  pqcVerify(pubkey, signature, message) -> bool
/// The signed message is QoreSign's message format:
///   "qorechain-msg-v1|" + chainId + "|" + text
/// where `text` is rebuilt here from the call's own arguments (see
/// requestText and approvalText), so a signature only ever covers this
/// registry, this officer and this exact action.
contract OnceRegistry {
    uint8 public constant OFFICERS = 3;
    uint64 public constant REQUEST_TTL = 1 days;

    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    address internal constant PQC_STATUS = 0x0000000000000000000000000000000000000a02;
    uint8 internal constant ML_DSA_87 = 1;
    bytes internal constant MESSAGE_DOMAIN = "qorechain-msg-v1|";
    bytes16 internal constant HEX = "0123456789abcdef";

    /// The chain whose signatures are accepted ("qorechain-diana" on testnet).
    string public chainId;
    /// Per-officer counter, so a request signature cannot be replayed.
    mapping(address => uint256) public requestNonce;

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
    error NoPqcKey();
    error NoProofOfPossession();
    error BadPqSignature();

    constructor(string memory chainId_) {
        chainId = chainId_;
    }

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

    /// @param pqSig ML-DSA-87 signature by the requesting officer over
    ///        requestText(consentId, msg.sender, requestNonce[msg.sender], reason).
    function requestAccess(uint256 consentId, string calldata reason, bytes calldata pqSig)
        external
        returns (uint256 requestId)
    {
        Consent storage c = _consent(consentId);
        if (!isActive(consentId)) revert ConsentInactive();
        uint8 idx = officerIndex(c.platformId, msg.sender);
        _checkPq(msg.sender, requestText(consentId, msg.sender, requestNonce[msg.sender], reason), pqSig);
        requestNonce[msg.sender] += 1;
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
    /// @param pqSig ML-DSA-87 signature by the approving officer over
    ///        approvalText(requestId, msg.sender, grantHash).
    function approveAccess(uint256 requestId, bytes32 grantHash, bytes calldata pqSig) external {
        (Request storage r, uint8 idx) = _decide(requestId);
        if (grantHash == bytes32(0)) revert EmptyGrant();
        _checkPq(msg.sender, approvalText(requestId, msg.sender, grantHash), pqSig);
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

    // ---------- post-quantum signatures ----------

    /// The text an officer signs to request access.
    function requestText(uint256 consentId, address officer, uint256 nonce, string memory reason)
        public
        view
        returns (bytes memory)
    {
        return abi.encodePacked(
            "Once: request access\nregistry: ", _hex(abi.encodePacked(address(this))),
            "\nconsent: ", _decimal(consentId),
            "\nofficer: ", _hex(abi.encodePacked(officer)),
            "\nnonce: ", _decimal(nonce),
            "\nreason: ", reason
        );
    }

    /// The text an officer signs to approve a request.
    function approvalText(uint256 requestId, address officer, bytes32 grantHash) public view returns (bytes memory) {
        return abi.encodePacked(
            "Once: approve access\nregistry: ", _hex(abi.encodePacked(address(this))),
            "\nrequest: ", _decimal(requestId),
            "\nofficer: ", _hex(abi.encodePacked(officer)),
            "\ngrant: ", _hex(abi.encodePacked(grantHash))
        );
    }

    function _checkPq(address signer, bytes memory text, bytes calldata pqSig) internal view {
        bytes memory pubkey = _provenKey(signer);
        bytes memory message = abi.encodePacked(MESSAGE_DOMAIN, chainId, "|", text);
        (bool ok, bytes memory ret) =
            PQC_VERIFY.staticcall(abi.encodeWithSignature("pqcVerify(bytes,bytes,bytes)", pubkey, pqSig, message));
        if (!ok || ret.length < 32 || !abi.decode(ret, (bool))) revert BadPqSignature();
    }

    /// The signer's ML-DSA-87 key from the chain's key registry. The precompile
    /// answers (registered, algorithmId, pubkey, proven); the SDK documents the
    /// first three only, so both shapes are read by the offset of `pubkey`.
    function _provenKey(address account) internal view returns (bytes memory pubkey) {
        (bool ok, bytes memory ret) = PQC_STATUS.staticcall(abi.encodeWithSignature("pqcKeyStatus(address)", account));
        if (!ok || ret.length < 96) revert NoPqcKey();
        uint256 registered;
        uint256 alg;
        uint256 offset;
        assembly {
            registered := mload(add(ret, 32))
            alg := mload(add(ret, 64))
            offset := mload(add(ret, 96))
        }
        if (offset != 0x60 && offset != 0x80) revert NoPqcKey();
        if (ret.length < offset + 32) revert NoPqcKey();
        uint256 len;
        assembly { len := mload(add(add(ret, 32), offset)) }
        if (registered != 1 || alg != ML_DSA_87 || len == 0 || ret.length < offset + 32 + len) revert NoPqcKey();
        if (offset == 0x80) {
            uint256 proven;
            assembly { proven := mload(add(ret, 128)) }
            if (proven != 1) revert NoProofOfPossession();
        }
        pubkey = new bytes(len);
        assembly {
            let src := add(add(ret, 64), offset)
            let dst := add(pubkey, 32)
            for { let i := 0 } lt(i, len) { i := add(i, 32) } { mstore(add(dst, i), mload(add(src, i))) }
        }
    }

    function _hex(bytes memory b) internal pure returns (bytes memory out) {
        out = new bytes(2 + b.length * 2);
        out[0] = "0";
        out[1] = "x";
        for (uint256 i; i < b.length; ++i) {
            out[2 + 2 * i] = HEX[uint8(b[i]) >> 4];
            out[3 + 2 * i] = HEX[uint8(b[i]) & 15];
        }
    }

    function _decimal(uint256 v) internal pure returns (bytes memory out) {
        if (v == 0) return "0";
        uint256 n;
        for (uint256 x = v; x != 0; x /= 10) ++n;
        out = new bytes(n);
        for (; v != 0; v /= 10) out[--n] = bytes1(uint8(48 + (v % 10)));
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
