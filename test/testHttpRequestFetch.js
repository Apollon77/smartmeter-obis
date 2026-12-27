/*jshint expr: true, esversion: 8 */
var chai = require('chai');
var expect = chai.expect;
var http = require('http');
var childProcess = require('child_process');
var path = require('path');
var nock = require('nock');
var mock = require('mock-require');
mock('serialport', 'virtual-serialport');

// Uses a real server, because timeouts and aborted connections can not be verified with nock
describe('test HttpRequestTransport requests', function() {
    this.timeout(15000);

    var JSON_BODY = '{"billingData:": {"assignment": [], "values": [{"obis":"0101010801FF","value":255.16,"unit":"kWh"}]}}';
    // Contains bytes which are no valid UTF-8
    var SML_BODY = Buffer.from('1b1b1b1b01010101760700190b4cbead6200620072630101760101070019063f3f8f0b0901454d48000041f045010163662d00760700190b4cbeae620062007263070177010b0901454d48000041f045070100620affff72620165063f2f357777078181c78203ff0101010104454d480177070100000009ff010101010b0901454d48000041f0450177070100010800ff6400018201621e52ff560009247a550177070100010801ff0101621e52ff560009247a550177070100010802ff0101621e52ff5600000000000177070100100700ff0101621b52ff55000016030177078181c78205ff0172620165063f2f3501018302e77ef33ea97bb6bba9bfa4fbd8b9f2ede51207b15acf6b98a237c21ca4982ee3ce18efe8438f1deba9d5c40eb68ae8f201010163574a00760700190b4cbeb16200620072630201710163d658000000001b1b1b1b1a03e566', 'hex');

    var server, handler, requests, transport, results, errors, logs;

    function start(options) {
        var SmartmeterObis = require('../index.js');
        transport = SmartmeterObis.init(Object.assign({
            protocol: 'JsonEfrProtocol',
            transport: 'HttpRequestTransport',
            transportHttpRequestUrl: 'http://127.0.0.1:' + server.address().port + '/data',
            transportHttpRequestTimeout: 5000, // the first request may be slow on busy machines
            requestInterval: -1,
            logger: function(message) { logs.push(String(message)); }
        }, options), function(err, result) {
            if (err) errors.push(err);
                else results.push(result);
        });
        transport.process();
    }

    function sleep(ms) {
        return new Promise(function(resolve) { setTimeout(resolve, ms); });
    }

    async function waitFor(condition) {
        for (var i = 0; i < 1000 && !condition(); i++) await sleep(10);
        expect(condition(), condition + ', log: ' + logs.join(' | ')).to.be.ok;
    }

    // nock is loaded by other tests and wraps fetch. The wrapped fetch loses the abort signal when the
    // garbage collector runs, so the timeout of the body sometimes would not work.
    before(function() {
        nock.restore();
    });

    after(function() {
        nock.activate();
    });

    beforeEach(function(done) {
        requests = [];
        results = [];
        errors = [];
        logs = [];
        server = http.createServer(function(req, res) {
            requests.push(req);
            handler(req, res);
        });
        server.listen(0, '127.0.0.1', done);
    });

    afterEach(function(done) {
        transport.stop();
        server.closeAllConnections();
        server.close(done);
    });

    it('delivers the data and can be started again after a single request', async function() {
        handler = function(req, res) { res.end(JSON_BODY); };
        start();
        await waitFor(function() { return results.length === 1; });
        expect(results[0]['1-1:1.8.1*255'].values[0].value).to.be.equal(255.16);
        expect(transport.stopRequests).to.be.true;
        transport.process();
        await waitFor(function() { return results.length === 2; });
        expect(logs).to.be.empty;
    });

    it('does not damage binary data', async function() {
        handler = function(req, res) { res.end(SML_BODY); };
        start({protocol: 'SmlProtocol'});
        await waitFor(function() { return results.length + errors.length; });
        expect(errors).to.be.empty;
        expect(results[0]['1-0:1.8.0*255'].values[0].value).to.be.equal(15338.5557);
    });

    it('uses the credentials of the URL', async function() {
        handler = function(req, res) { res.end(JSON_BODY); };
        start({transportHttpRequestUrl: 'http://user:p%40ss@127.0.0.1:' + server.address().port + '/data'});
        await waitFor(function() { return results.length; });
        expect(requests[0].headers.authorization).to.be.equal('Basic ' + Buffer.from('user:p@ss').toString('base64'));
    });

    it('logs errors and requests again', async function() {
        handler = function(req, res) {
            if (requests.length === 1) res.statusCode = 503;
            res.end(JSON_BODY);
        };
        start({requestInterval: 0.05});
        await waitFor(function() { return results.length; });
        expect(logs[0]).to.be.equal('ERROR ON HTTP REQUEST: 503: null');
    });

    it('logs the reason of connection errors', async function() {
        start({transportHttpRequestUrl: 'http://127.0.0.1:1/'}); // blocked port or refused connection
        await waitFor(function() { return logs.length; });
        expect(logs[0]).to.match(/^ERROR ON HTTP REQUEST: : /);
        expect(logs[0]).not.to.match(/fetch failed/);
    });

    it('stops waiting for the header after the timeout', async function() {
        handler = function() {};
        start({transportHttpRequestTimeout: 300});
        await waitFor(function() { return logs.length; });
        expect(logs[0]).to.match(/Timeout after 300ms/);
    });

    it('stops waiting for the body after the timeout', async function() {
        handler = function(req, res) { res.write(JSON_BODY.slice(0, 20)); };
        start({transportHttpRequestTimeout: 300});
        await waitFor(function() { return logs.length; });
        expect(logs[0]).to.match(/Timeout after 300ms/);
        expect(results).to.be.empty;
    });

    it('accepts slow responses as long as data is received', async function() {
        handler = async function(req, res) {
            for (var i = 0; i < JSON_BODY.length; i += 20) {
                res.write(JSON_BODY.slice(i, i + 20));
                await sleep(500);
            }
            res.end();
        };
        start({transportHttpRequestTimeout: 2000}); // the response takes 3 seconds
        await waitFor(function() { return results.length + logs.length; });
        expect(logs).to.be.empty;
        expect(results.length).to.be.equal(1);
    });

    it('stop cancels a running request', async function() {
        var closed = false;
        handler = function(req, res) { res.on('close', function() { closed = true; }); };
        start({requestInterval: 0});
        await waitFor(function() { return requests.length; });
        await new Promise(function(resolve) { transport.stop(resolve); });
        await waitFor(function() { return closed; });
        await sleep(50);
        expect(requests.length).to.be.equal(1);
        expect(logs).to.be.empty;
        expect(results.length + errors.length).to.be.equal(0);
    });

    it('does not hide exceptions of the user callback', async function() {
        handler = function(req, res) { res.end(JSON_BODY); };
        start({requestInterval: 60}); // only to have a transport for afterEach
        var script = 'process.on("uncaughtException", function(err, origin) { console.log(origin + " " + err.message); process.exit(0); });' +
            'var P = require("./lib/protocols/JsonEfrProtocol"), T = require("./lib/transports/HttpRequestTransport");' +
            'var o = {transportHttpRequestUrl: process.argv[1], requestInterval: -1, logger: console.log};' +
            'var t = new T(o, new P(o, function() { throw new Error("user error"); })); t.init(); t.process();';
        var output = await new Promise(function(resolve, reject) {
            childProcess.execFile(process.execPath, ['-e', script, 'http://127.0.0.1:' + server.address().port + '/'],
                {cwd: path.join(__dirname, '..'), timeout: 12000}, function(err, stdout) { return err ? reject(err) : resolve(stdout); });
        });
        expect(output.trim()).to.be.equal('uncaughtException user error');
    });
});
