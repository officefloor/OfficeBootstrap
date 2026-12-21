// Stands in for DNS, for a domain the person brings in the build test, as the
// domain is not real. OfficeBuild asks it which name servers the domain
// answers from, with officebuild.dnsServer, as OFFICEASSISTANT_DNS_SERVER
// tells OfficeAssistant. It answers only NS queries, with the name servers set
// for each domain, as the person sets them where they bought it. Any other
// domain does not exist.
//
// Usage: const dns = require('./dns.cjs'); dns.serve(port); dns.set(domain, servers)

const dgram = require('node:dgram');

// Name servers set for each domain, by its name in lower case
const set = new Map();

// Reads the name asked, from the question after the 12 bytes of the header
function question(query) {
	const labels = [];
	let offset = 12;
	for (let length = query[offset]; length > 0; length = query[offset]) {
		labels.push(query.subarray(offset + 1, offset + 1 + length).toString('ascii'));
		offset += 1 + length;
	}
	offset += 1; // the end of the name
	return { name: labels.join('.').toLowerCase(), type: query.readUInt16BE(offset), end: offset + 4 };
}

function encodeName(name) {
	const parts = [];
	for (const label of name.replace(/\.$/, '').split('.')) {
		parts.push(Buffer.from([label.length]), Buffer.from(label, 'ascii'));
	}
	parts.push(Buffer.from([0]));
	return Buffer.concat(parts);
}

function answer(query) {
	const asked = question(query);
	const servers = (asked.type === 2) ? (set.get(asked.name) || []) : [];
	const header = Buffer.alloc(12);
	query.copy(header, 0, 0, 2); // the id
	header.writeUInt16BE(set.has(asked.name) ? 0x8180 : 0x8183, 2); // answered, else no such name
	header.writeUInt16BE(1, 4);
	header.writeUInt16BE(servers.length, 6);
	const records = servers.map((server) => {
		const data = encodeName(server);
		const record = Buffer.alloc(12);
		record.writeUInt16BE(0xC00C, 0); // the name asked
		record.writeUInt16BE(2, 2); // NS
		record.writeUInt16BE(1, 4); // IN
		record.writeUInt32BE(60, 6);
		record.writeUInt16BE(data.length, 10);
		return Buffer.concat([record, data]);
	});
	return Buffer.concat([header, query.subarray(12, asked.end), ...records]);
}

module.exports = {
	serve(port) {
		const socket = dgram.createSocket('udp4');
		socket.on('message', (query, from) => {
			try {
				socket.send(answer(query), from.port, from.address);
			} catch (error) {
				console.log(`DNS query not answered: ${error.message}`);
			}
		});
		socket.bind(port, '127.0.0.1', () => console.log(`Standing in for DNS on 127.0.0.1:${port}`));
		return socket;
	},
	set(domain, servers) {
		set.set(domain.toLowerCase(), servers);
	}
};
