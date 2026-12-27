/*jshint expr: true*/
var chai = require('chai');
var expect = chai.expect;
var mock = require('mock-stdin');

var d0Message = '/ISk5MT174-0001\r\n\u00021-0:1.8.0*255(000123.456*kWh)\r\n!\r\n\u0003';

describe('test StdInTransport with requestInterval 0', function() {
    this.timeout(60000);

    ['0', 0].forEach(function(requestInterval) {
        it('reads all messages with requestInterval ' + JSON.stringify(requestInterval), function(done) {
            var stdinMock = mock.stdin();
            var SmartmeterObis = require('../index.js');
            var counter = 0;

            var smTransport = SmartmeterObis.init({
                'protocol': 'D0Protocol',
                'transport': 'StdInTransport',
                'requestInterval': requestInterval,
                'debug': 0
            }, function(err, obisResult) {
                expect(err).to.be.null;
                expect(obisResult['1-0:1.8.0*255'].values[0].value).to.be.equal(123.456);
                counter++;
            });
            smTransport.process();

            var timer = setInterval(function() {
                stdinMock.send(Buffer.from(d0Message));
            }, 100);
            setTimeout(function() {
                clearInterval(timer);
                smTransport.stop(function() {
                    stdinMock.restore();
                    expect(counter).to.be.at.least(5);
                    done();
                });
            }, 1000);
        });
    });

    it('processes no further messages after stop is called in the callback', function(done) {
        var stdinMock = mock.stdin();
        var SmartmeterObis = require('../index.js');
        var counter = 0;

        var smTransport = SmartmeterObis.init({
            'protocol': 'D0Protocol',
            'transport': 'StdInTransport',
            'transportStdInMessageTimeout': 300,
            'requestInterval': 0,
            'debug': 0
        }, function() {
            counter++;
            smTransport.stop();
        });
        smTransport.process();
        stdinMock.send(Buffer.from(d0Message + d0Message + d0Message));

        setTimeout(function() {
            stdinMock.restore();
            expect(counter).to.be.equal(1);
            expect(smTransport.messageTimeoutTimer).to.be.null;
            done();
        }, 1000);
    });

    it('continues reading after an error', function(done) {
        var stdinMock = mock.stdin();
        var SmartmeterObis = require('../index.js');
        var results = [];

        var smTransport = SmartmeterObis.init({
            'protocol': 'D0Protocol',
            'transport': 'StdInTransport',
            'requestInterval': 0,
            'debug': 0
        }, function(err) {
            results.push(err ? err.message : 'data');
        });
        smTransport.process();
        stdinMock.send(Buffer.from('/ISk5MT174-0001\r\n\u0002ABCDEF\r\n!\r\n\u0003'));

        setTimeout(function() {
            stdinMock.send(Buffer.from(d0Message));
            setTimeout(function() {
                smTransport.stop(function() {
                    stdinMock.restore();
                    expect(results).to.be.deep.equal(['no data available', 'data']);
                    done();
                });
            }, 200);
        }, 200);
    });
});
