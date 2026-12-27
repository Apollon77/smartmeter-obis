/*jshint expr: true*/
var fs = require('fs');
var os = require('os');
var path = require('path');
var chai = require('chai');
var expect = chai.expect;
var mock = require('mock-require');
mock('serialport', 'virtual-serialport');

var smlMessage = Buffer.from('1b1b1b1b01010101760700190b4cbead6200620072630101760101070019063f3f8f0b0901454d48000041f045010163662d00760700190b4cbeae620062007263070177010b0901454d48000041f045070100620affff72620165063f2f357777078181c78203ff0101010104454d480177070100000009ff010101010b0901454d48000041f0450177070100010800ff6400018201621e52ff560009247a550177070100010801ff0101621e52ff560009247a550177070100010802ff0101621e52ff5600000000000177070100100700ff0101621b52ff55000016030177078181c78205ff0172620165063f2f3501018302e77ef33ea97bb6bba9bfa4fbd8b9f2ede51207b15acf6b98a237c21ca4982ee3ce18efe8438f1deba9d5c40eb68ae8f201010163574a00760700190b4cbeb16200620072630201710163d658000000001b1b1b1b1a03e566', 'hex');
smlMessage[200]++; // wrong checksum

describe('test LocalFileTransport errors', function() {
    this.timeout(60000);

    it('reads the file again after errors', function(done) {
        var SmartmeterObis = require('../index.js');
        var fileName = path.join(os.tmpdir(), 'smartmeter-obis-test-' + process.pid + '.d0');
        var results = [];

        var smTransport = SmartmeterObis.init({
            'protocol': 'D0Protocol',
            'transport': 'LocalFileTransport',
            'transportLocalFilePath': fileName,
            'requestInterval': 1,
            'obisNameLanguage': 'en',
            'debug': 0
        }, function(err, obisResult) {
            results.push(err ? err.message : obisResult);
            if (results.length === 1) fs.writeFileSync(fileName, 'something else');
            if (results.length === 2) fs.writeFileSync(fileName, '/ISk5MT174-0001\r\n1-0:1.8.0*255(000123.456*kWh)\r\n!\r\n');
        });
        smTransport.process();

        setTimeout(function() {
            smTransport.stop(function() {
                fs.unlinkSync(fileName);
                expect(results.length).to.be.at.least(3);
                expect(results[0]).to.be.equal('File does not exist');
                expect(results[1]).to.contain('do not match protocol');
                expect(results[2]['1-0:1.8.0*255'].values[0].value).to.be.equal(123.456);
                done();
            });
        }, 11500);
    });

    [
        ['SmlProtocol', smlMessage, ['Message CRC-Check invalid -> no data available']],
        ['JsonEfrProtocol', 'null', []]
    ].forEach(function(setup) {
        it('handles wrong content with requestInterval 0 and ' + setup[0], function(done) {
            var SmartmeterObis = require('../index.js');
            var fileName = path.join(os.tmpdir(), 'smartmeter-obis-test-' + process.pid + '.' + setup[0]);
            var errors = [];
            var counter = 0;
            fs.writeFileSync(fileName, setup[1]);

            var smTransport = SmartmeterObis.init({
                'protocol': setup[0],
                'transport': 'LocalFileTransport',
                'transportLocalFilePath': fileName,
                'requestInterval': '0',
                'debug': 0
            }, function(err) {
                if (err) errors.push(err.message);
            });
            var processFile = smTransport.process;
            smTransport.process = function() {
                counter++;
                processFile.call(smTransport);
            };
            smTransport.process();

            setTimeout(function() {
                smTransport.stop(function() {
                    fs.unlinkSync(fileName);
                    expect(errors).to.be.deep.equal(setup[2]);
                    if (errors.length) expect(counter).to.be.equal(1); // next attempt after 5 seconds
                        else expect(counter).to.be.above(5);
                    done();
                });
            }, 1000);
        });
    });

    [undefined, './does-not-exist.sml'].forEach(function(fileName) {
        it('stops after a missing file with a negative requestInterval: ' + fileName, function(done) {
            var SmartmeterObis = require('../index.js');
            var errCounter = 0;

            var smTransport = SmartmeterObis.init({
                'protocol': 'SmlProtocol',
                'transport': 'LocalFileTransport',
                'transportLocalFilePath': fileName,
                'requestInterval': -1,
                'debug': 0
            }, function(err) {
                expect(err.message).to.be.equal('File does not exist');
                errCounter++;
            });
            smTransport.process();

            setTimeout(function() {
                expect(errCounter).to.be.equal(1);
                expect(smTransport.stopRequests).to.be.true;
                done();
            }, 500);
        });
    });
});
